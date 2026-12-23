#!/usr/bin/env node
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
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

const transport = new StdioServerTransport();
await server.connect(transport);
