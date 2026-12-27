import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

const json = (path: string) => JSON.parse(readFileSync(path, "utf8"));

test("desktop native titlebar starts in the same dark Aurora theme as app content", () => {
  const base = json("src-tauri/tauri.conf.json");
  const css = readFileSync("src/app/theme.css", "utf8");
  assert.match(css, /html\s*\{\s*color-scheme:\s*dark;/);
  assert.equal(base.app.windows.length, 1);
  assert.equal(base.app.windows[0].theme, "Dark");
  assert.notEqual(base.app.windows[0].decorations, false);
  assert.equal(base.app.windows[0].titleBarStyle ?? "Visible", "Visible");
  const schema = json("node_modules/@tauri-apps/cli/config.schema.json");
  assert.ok(
    schema.definitions.Theme.oneOf.some((entry: { enum: string[] }) =>
      entry.enum.includes("Dark"),
    ),
  );
});

test("the app-only desktop theme needs no theme IPC capability and does not change mobile window settings", () => {
  for (const platform of ["android", "ios"]) {
    const config = json(`src-tauri/tauri.${platform}.conf.json`);
    assert.equal(config.app.windows[0].theme, undefined);
    assert.equal(config.app.windows[0].label, "main");
  }
  for (const file of readdirSync("src-tauri/capabilities")) {
    if (!file.endsWith(".json")) continue;
    const capability = json(`src-tauri/capabilities/${file}`);
    assert.ok(!capability.permissions.includes("core:window:allow-set-theme"));
    assert.ok(!capability.permissions.includes("core:app:allow-set-app-theme"));
  }
});
