import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";

test("desktop main window has the event permissions required by the MCP bridge", async () => {
  const capabilityPath = path.join(
    process.cwd(),
    "src-tauri",
    "capabilities",
    "default.json",
  );
  const capability = JSON.parse(await readFile(capabilityPath, "utf8")) as {
    windows: string[];
    permissions: string[];
  };

  assert.deepEqual(capability.windows, ["main"]);
  assert.deepEqual(capability.permissions, [
    "core:event:allow-listen",
    "core:event:allow-unlisten",
  ]);
});
