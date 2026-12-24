#!/usr/bin/env node
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { createConnection } from "node:net";
import { homedir } from "node:os";
import { randomUUID } from "node:crypto";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const reportDirectory = path.join(root, ".qa");
const reportPath = path.join(reportDirectory, "last-report.json");
const npm = process.platform === "win32" ? "npm.cmd" : "npm";
const suites = {
  tests: ["test"],
  typecheck: ["typecheck"],
  lint: ["lint"],
  format: ["format:check"],
  build: ["build"],
  all: ["test", "typecheck", "lint", "format:check", "build"],
};
let running = false;
const appSocketPath =
  process.env.HRAPANET_MCP_SOCKET ??
  path.join(
    homedir(),
    "Library",
    "Application Support",
    "net.xrapa.hrapanet",
    "mcp",
    "control.sock",
  );

function callRunningApp(method, params = {}) {
  return new Promise((resolve, reject) => {
    const request = { id: randomUUID(), method, params };
    const frame = JSON.stringify(request) + "\n";
    if (Buffer.byteLength(frame) > 1_000_000) {
      reject(new Error("Слишком большой запрос к ХрапаНет."));
      return;
    }
    const socket = createConnection(appSocketPath);
    socket.setEncoding("utf8");
    let output = "";
    let responseBytes = 0;
    let settled = false;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      if (error) reject(error);
      else resolve(value);
    };
    socket.setTimeout(50_000, () =>
      finish(new Error("Timed out waiting for ХрапаНет.")),
    );
    socket.once("connect", () => socket.write(frame));
    socket.on("data", (chunk) => {
      output += chunk;
      responseBytes += Buffer.byteLength(chunk);
      if (responseBytes > 1_000_000) {
        finish(new Error("ХрапаНет вернула слишком большой ответ."));
        return;
      }
      const newline = output.indexOf("\n");
      if (newline < 0) return;
      try {
        const response = JSON.parse(output.slice(0, newline));
        if (response.id !== request.id)
          throw new Error("Ответ MCP относится к другому запросу.");
        if (response.error) throw new Error(response.error);
        if (response.result?.error) throw new Error(response.result.error);
        finish(null, response.result);
      } catch (error) {
        finish(error instanceof Error ? error : new Error(String(error)));
      }
    });
    socket.once("error", (error) =>
      finish(
        new Error(
          `Не удалось подключиться к приложению ХрапаНет (${error.message}). Откройте приложение Mac и повторите запрос.`,
        ),
      ),
    );
    socket.once("end", () => {
      if (!settled) finish(new Error("ХрапаНет закрыла MCP-соединение."));
    });
  });
}

function registerAppTool(
  name,
  title,
  description,
  inputSchema,
  method,
  mapArgs = () => ({}),
) {
  server.registerTool(
    name,
    { title, description, inputSchema },
    async (args) => {
      try {
        const result = await callRunningApp(method, mapArgs(args));
        return {
          content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
        };
      } catch (error) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: error instanceof Error ? error.message : String(error),
            },
          ],
        };
      }
    },
  );
}

function runCommand(script) {
  return new Promise((resolve) => {
    const startedAt = new Date().toISOString();
    const child = spawn(npm, ["run", script], {
      cwd: root,
      env: { ...process.env, CI: "1", npm_config_color: "false" },
      shell: process.platform === "win32",
      windowsHide: true,
    });
    let output = "";
    const append = (chunk) => {
      output = (output + chunk.toString()).slice(-25_000);
    };
    child.stdout.on("data", append);
    child.stderr.on("data", append);
    const timeout = setTimeout(
      () => {
        child.kill("SIGTERM");
      },
      10 * 60 * 1000,
    );
    child.on("error", (error) => {
      clearTimeout(timeout);
      resolve({
        script,
        startedAt,
        durationMs: 0,
        exitCode: 127,
        output: error.message,
      });
    });
    child.on("close", (code, signal) => {
      clearTimeout(timeout);
      resolve({
        script,
        startedAt,
        durationMs: Math.max(0, Date.now() - new Date(startedAt).getTime()),
        exitCode: code ?? (signal ? 1 : 0),
        output,
      });
    });
  });
}

const server = new McpServer({ name: "xrapa-qa", version: "1.0.0" });

server.registerTool(
  "list_qa_suites",
  {
    title: "List available QA suites",
    description:
      "Lists fixed, safe-to-run repository checks. The server accepts no arbitrary shell commands and does not read user recordings or profiles.",
  },
  async () => ({
    content: [
      {
        type: "text",
        text: JSON.stringify(
          Object.keys(suites).map((name) => ({
            name,
            scripts: suites[name],
            usesIsolatedTestFixtures: true,
          })),
          null,
          2,
        ),
      },
    ],
  }),
);

server.registerTool(
  "run_qa_suite",
  {
    title: "Run a QA suite",
    description:
      "Runs one allowlisted npm check and stores its bounded text output under the ignored .qa folder. 'all' runs tests, typecheck, lint, formatting, and production build. It never touches the app's IndexedDB or recordings.",
    inputSchema: { suite: z.enum(Object.keys(suites)) },
  },
  async ({ suite }) => {
    if (running) {
      return {
        isError: true,
        content: [
          { type: "text", text: "Another QA run is already in progress." },
        ],
      };
    }
    running = true;
    try {
      const results = [];
      for (const script of suites[suite]) {
        const result = await runCommand(script);
        results.push(result);
        if (result.exitCode !== 0) break;
      }
      const report = {
        suite,
        completedAt: new Date().toISOString(),
        success:
          results.length === suites[suite].length &&
          results.every((item) => item.exitCode === 0),
        isolatedFromUserData: true,
        results,
      };
      await mkdir(reportDirectory, { recursive: true });
      await writeFile(reportPath, JSON.stringify(report, null, 2), "utf8");
      const text = results
        .map(
          (item) =>
            `npm run ${item.script}: exit ${item.exitCode}\n${item.output}`,
        )
        .join("\n\n");
      return {
        isError: !report.success,
        content: [
          {
            type: "text",
            text: `Suite ${suite}: ${report.success ? "PASS" : "FAIL"}\nReport saved to .qa/last-report.json\n\n${text}`,
          },
        ],
      };
    } finally {
      running = false;
    }
  },
);

server.registerTool(
  "get_last_qa_report",
  {
    title: "Read the last QA report",
    description:
      "Returns the latest allowlisted test/check run summary and bounded console output. The report contains no app profile or audio data.",
  },
  async () => {
    try {
      const report = await readFile(reportPath, "utf8");
      return { content: [{ type: "text", text: report }] };
    } catch {
      return {
        content: [
          {
            type: "text",
            text: "No report yet. Call run_qa_suite with a listed suite first.",
          },
        ],
      };
    }
  },
);

registerAppTool(
  "app_status",
  "Inspect the running ХрапаНет app",
  "Reads live app status, current screen, recording state, alarm settings, and local recording count. Requires the macOS app to be open.",
  {},
  "app.status",
);
registerAppTool(
  "list_recordings",
  "List local recordings",
  "Returns locally stored recording metadata and journal entries. This may include sensitive sleep and health-related notes.",
  {},
  "recordings.list",
);
registerAppTool(
  "get_recording",
  "Read a recording and journal entry",
  "Reads one recording's metadata, snore markers, measurements, and journal data from this Mac.",
  { id: z.string().min(1).max(128) },
  "recordings.get",
  ({ id }) => ({ id }),
);
registerAppTool(
  "read_recording_audio_part",
  "Read a local audio segment",
  "Returns one original compressed MediaRecorder audio part as base64. Parts are typically about ten seconds; audio remains on this Mac and is returned to the MCP client only when explicitly requested.",
  { id: z.string().min(1).max(128), index: z.number().int().min(0) },
  "recordings.audio_part",
  ({ id, index }) => ({ id, index }),
);
registerAppTool(
  "get_app_settings",
  "Read app settings",
  "Reads local settings including the profile and alarm configuration, excluding custom audio data. Treat the response as private personal data.",
  {},
  "settings.get",
);
registerAppTool(
  "update_app_settings",
  "Change app settings",
  "Updates local app settings. Provide a partial settings object; profile and alarm objects are merged. Changes are persisted to this Mac. Returns only the save acknowledgement.",
  { settings: z.record(z.string(), z.unknown()) },
  "settings.update",
  ({ settings }) => ({ settings }),
);
registerAppTool(
  "start_recording",
  "Start a night recording",
  "Waits for microphone recording to start. The app may request microphone permission and the room audio will be saved locally; poll app_status to observe preparation and recording state.",
  {},
  "recording.start",
);
registerAppTool(
  "stop_recording",
  "Stop the active recording",
  "Stops microphone recording and saves captured audio and analysis results.",
  {},
  "recording.stop",
);
registerAppTool(
  "navigate_app",
  "Navigate the app",
  "Switches the running app to one of its main sections.",
  {
    page: z.enum([
      "overview",
      "record",
      "nights",
      "trends",
      "journal",
      "settings",
    ]),
  },
  "navigation.go",
  ({ page }) => ({ page }),
);
registerAppTool(
  "delete_recording",
  "Delete a local recording",
  "Permanently deletes the selected recording, associated journal, audio, and its Mac filesystem mirror. This action cannot be undone.",
  { id: z.string().min(1).max(128) },
  "recordings.delete",
  ({ id }) => ({ id }),
);
registerAppTool(
  "clear_app_data",
  "Clear all local app data",
  "DESTRUCTIVE: permanently deletes all local audio recordings, journals, profile, settings, and personalization data from this Mac. Cannot be undone.",
  {},
  "data.clear",
);

const transport = new StdioServerTransport();
await server.connect(transport);
