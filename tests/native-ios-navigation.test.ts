import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const css = readFileSync(
  new URL("../src/app/sleep-tools.css", import.meta.url),
  "utf8",
).replace(/\/\*[\s\S]*?\*\//g, "");

test("native iOS tab bar avoids WKWebView blur and transformed AX hit bounds", () => {
  const rule = css.match(
    /\.native-mobile:not\(\.native-android\) \.mobile-glass-tabs\s*\{([^}]+)\}/,
  )?.[1];
  assert.ok(rule, "native iOS-specific geometry mitigation must be present");
  assert.match(rule, /left:\s*0;/);
  assert.match(rule, /right:\s*0;/);
  assert.match(rule, /margin-inline:\s*auto;/);
  assert.match(rule, /transform:\s*none;/);
  assert.match(rule, /-webkit-backdrop-filter:\s*none;/);
  assert.match(rule, /backdrop-filter:\s*none;/);
  assert.match(rule, /background:\s*linear-gradient\(/);
  assert.doesNotMatch(rule, /width:|display:\s*none/);
  // Preserve the generic glass visual design and the independent Android fix.
  assert.match(
    css,
    /\.mobile-glass-tabs\s*\{[^}]*position:\s*fixed;[^}]*backdrop-filter:\s*blur/,
  );
  assert.match(
    css,
    /\.native-android \.mobile-glass-tabs\s*\{[^}]*transform:\s*none;/,
  );
});
