import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const root = process.cwd();
const serverScript = path.join(root, "scripts", "qa-mcp-server.mjs");

test("local MCP exposes fixed QA and macOS app tools over stdio", async () => {
  const client = new Client({ name: "qa-smoke-test", version: "1.0.0" });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [serverScript],
    cwd: root,
    stderr: "pipe",
  });
  const stderr = transport.stderr;
  let stderrText = "";
  stderr?.on("data", (chunk: Buffer) => {
    stderrText += chunk.toString();
  });
  try {
    await client.connect(transport);
    const { tools } = await client.listTools();
    const names = tools.map((tool) => tool.name).sort();
    assert.deepEqual(names, [
      "app_status",
      "clear_app_data",
      "delete_recording",
      "get_app_settings",
      "get_last_qa_report",
      "get_recording",
      "list_qa_suites",
      "list_recordings",
      "navigate_app",
      "read_recording_audio_part",
      "run_qa_suite",
      "start_recording",
      "stop_recording",
      "update_app_settings",
    ]);
    const suiteList = await client.callTool({ name: "list_qa_suites" });
    assert.match(JSON.stringify(suiteList), /usesIsolatedTestFixtures/);
  } finally {
    await client.close();
  }
  assert.equal(stderrText, "");
});

test("app tools relay a request through the configured local socket", async () => {
  const { createServer } = await import("node:net");
  const { mkdtemp, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const socketDirectory = await mkdtemp(path.join(tmpdir(), "xrapanet-mcp-"));
  const socketPath = path.join(socketDirectory, "control.sock");
  const server = createServer((socket) => {
    let line = "";
    socket.on("data", (chunk) => {
      line += chunk.toString("utf8");
      const newline = line.indexOf("\n");
      if (newline < 0) return;
      const request = JSON.parse(line.slice(0, newline)) as {
        id: string;
        method: string;
      };
      const response = Buffer.from(
        JSON.stringify({
          id: request.method === "navigation.go" ? "wrong-id" : request.id,
          result: {
            page: "overview",
            mode: "idle",
            loaded: true,
            label: "Я",
          },
        }) + "\n",
      );
      const split = response.indexOf("Я") + 1;
      socket.write(response.subarray(0, split));
      setTimeout(() => socket.end(response.subarray(split)), 20);
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(socketPath, resolve);
  });
  const client = new Client({ name: "qa-app-bridge-smoke", version: "1.0.0" });
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      (entry): entry is [string, string] => typeof entry[1] === "string",
    ),
  );
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [serverScript],
    cwd: root,
    env: { ...env, HRAPANET_MCP_SOCKET: socketPath },
    stderr: "pipe",
  });
  try {
    await client.connect(transport);
    const result = await client.callTool({ name: "app_status" });
    const content = result.content as Array<{ type: string; text?: string }>;
    assert.equal(content[0]?.type, "text");
    const payload = JSON.parse(content[0]?.text ?? "null") as {
      page: string;
      mode: string;
      loaded: boolean;
    };
    assert.deepEqual(payload, {
      page: "overview",
      mode: "idle",
      loaded: true,
      desktop: false,
      paused: false,
      microphoneMeterAvailable: false,
      hasActiveRecording: false,
    });
    const splitText = await client.callTool({ name: "list_recordings" });
    assert.match(JSON.stringify(splitText.content), /Я/);
    const mismatch = await client.callTool({
      name: "navigate_app",
      arguments: { page: "overview" },
    });
    assert.equal(mismatch.isError, true);
    assert.match(JSON.stringify(mismatch.content), /другому запросу/);
    const oversized = await client.callTool({
      name: "update_app_settings",
      arguments: { settings: { name: "Я".repeat(510000) } },
    });
    assert.equal(oversized.isError, true);
    assert.match(JSON.stringify(oversized.content), /Слишком большой запрос/);
  } finally {
    await client.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(socketDirectory, { recursive: true, force: true });
  }
});
