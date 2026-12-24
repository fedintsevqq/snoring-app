import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const root = process.cwd();
const serverScript = path.join(root, "scripts", "mac-user-mcp-server.mjs");

test("full Mac-user MCP requires explicit opt-in", () => {
  const env = { ...process.env };
  delete env.HRAPANET_ENABLE_FULL_MAC_ACCESS;
  const result = spawnSync(process.execPath, [serverScript], {
    cwd: root,
    env,
    encoding: "utf8",
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Full Mac-user MCP is disabled/);
});

test("optional Mac-user MCP exposes bounded home-file and shell tools", async () => {
  const client = new Client({ name: "mac-user-mcp-test", version: "1.0.0" });
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      (entry): entry is [string, string] => typeof entry[1] === "string",
    ),
  );
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [serverScript],
    cwd: root,
    env: { ...env, HRAPANET_ENABLE_FULL_MAC_ACCESS: "1" },
    stderr: "pipe",
  });
  const scratch = await mkdtemp(path.join(os.homedir(), ".xrapa-mcp-test-"));
  const relativeScratch = path.relative(os.homedir(), scratch);
  try {
    await client.connect(transport);
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map((tool) => tool.name).sort(), [
      "mac_delete_path",
      "mac_list_directory",
      "mac_move_path",
      "mac_read_file",
      "mac_run_shell",
      "mac_user_info",
      "mac_write_file",
    ]);

    const write = await client.callTool({
      name: "mac_write_file",
      arguments: {
        path: `${relativeScratch}/before.txt`,
        content: "private local test fixture",
      },
    });
    assert.notEqual(write.isError, true);

    const read = await client.callTool({
      name: "mac_read_file",
      arguments: { path: `${relativeScratch}/before.txt` },
    });
    assert.match(JSON.stringify(read), /private local test fixture/);

    const move = await client.callTool({
      name: "mac_move_path",
      arguments: {
        source: `${relativeScratch}/before.txt`,
        destination: `${relativeScratch}/after.txt`,
      },
    });
    assert.notEqual(move.isError, true);

    const rejected = await client.callTool({
      name: "mac_read_file",
      arguments: { path: "../outside-home.txt" },
    });
    assert.equal(rejected.isError, true);

    const command = await client.callTool({
      name: "mac_run_shell",
      arguments: { command: "printf local-mcp-ok", cwd: "~" },
    });
    assert.match(JSON.stringify(command), /local-mcp-ok/);

    const deletion = await client.callTool({
      name: "mac_delete_path",
      arguments: { path: relativeScratch, recursive: true },
    });
    assert.notEqual(deletion.isError, true);
  } finally {
    await client.close();
    await rm(scratch, { recursive: true, force: true });
  }
});
