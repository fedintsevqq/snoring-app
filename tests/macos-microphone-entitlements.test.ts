import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";

const tauri = JSON.parse(readFileSync("src-tauri/tauri.conf.json", "utf8"));

test("macOS microphone entitlement is configured for hardened-runtime app signatures", () => {
  const relativePath = tauri.bundle.macOS.entitlements;
  assert.equal(relativePath, "Entitlements.plist");
  assert.notEqual(tauri.bundle.macOS.hardenedRuntime, false);
  const entitlements = readFileSync(resolve("src-tauri", relativePath), "utf8");
  assert.match(
    entitlements,
    /<key>com\.apple\.security\.device\.audio-input<\/key>\s*<true\s*\/>/,
  );
  assert.deepEqual(
    [...entitlements.matchAll(/<key>([^<]+)<\/key>/g)].map((match) => match[1]),
    ["com.apple.security.device.audio-input"],
  );
});

test("macOS microphone privacy usage description remains present", () => {
  const info = readFileSync("src-tauri/Info.plist", "utf8");
  assert.match(
    info,
    /<key>NSMicrophoneUsageDescription<\/key>\s*<string>[^<]+<\/string>/,
  );
});
