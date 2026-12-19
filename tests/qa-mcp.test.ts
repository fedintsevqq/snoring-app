import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const root = process.cwd();
const serverScript = path.join(root, "scripts", "qa-mcp-server.mjs");

test("local QA MCP exposes only fixed test and report tools over stdio", async () => {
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
      "get_last_qa_report",
      "list_qa_suites",
      "run_qa_suite",
    ]);
    const suiteList = await client.callTool({ name: "list_qa_suites" });
    assert.match(JSON.stringify(suiteList), /usesIsolatedTestFixtures/);
  } finally {
    await client.close();
  }
  assert.equal(stderrText, "");
});
