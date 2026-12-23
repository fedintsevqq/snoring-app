import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import test from "node:test";
import {
  collectInlineScriptHashes,
  createCsp,
  createSecurityHeaders,
} from "../scripts/security-headers.mjs";

test("CSP hashes only actual inline scripts and deduplicates identical blocks", () => {
  const html = `
    <script src="/app.js">not inline code</script>
    <script>globalThis.boot = true;</script>
    <script>globalThis.boot = true;</script>
    <script type="application/json">{"app":"xrapa"}</script>
  `;
  const expected = createHash("sha256")
    .update("globalThis.boot = true;")
    .digest("base64");
  const hashes = collectInlineScriptHashes(html);

  assert.deepEqual(hashes, [`'sha256-${expected}'`]);
});

test("web CSP permits only Arena preview embedding and blocks unsafe scripts", () => {
  const csp = createCsp(["'sha256-test-hash'"]);
  assert.match(csp, /script-src 'self' 'wasm-unsafe-eval' 'sha256-test-hash'/);
  assert.match(csp, /script-src[^;]*'wasm-unsafe-eval'/);
  assert.doesNotMatch(csp, /script-src[^;]*(?:'unsafe-inline'|'unsafe-eval')/);
  assert.match(csp, /object-src 'none'/);
  assert.match(
    csp,
    /frame-ancestors 'self' https:\/\/arena\.ai https:\/\/\*\.arena\.ai https:\/\/\*\.e2b\.app/,
  );
  assert.match(csp, /base-uri 'self'/);
  assert.doesNotMatch(csp, /script-src[^;]*(?:'unsafe-inline'|'unsafe-eval')/);
  assert.equal("X-Frame-Options" in createSecurityHeaders(csp), false);
});

test("desktop bundler caches Windows tools in the workspace instead of the service profile", async () => {
  const configuration = JSON.parse(
    await readFile("src-tauri/tauri.conf.json", "utf8"),
  );
  assert.equal(configuration.bundle.useLocalToolsDir, true);
});

test("desktop CSP allows only required Tauri IPC and secure response headers", () => {
  const csp = createCsp([], { desktop: true });
  assert.match(csp, /frame-ancestors 'none'/);
  assert.match(csp, /ipc: http:\/\/ipc\.localhost/);
  assert.doesNotMatch(csp, /script-src[^;]*(?:'unsafe-inline'|'unsafe-eval')/);
  assert.doesNotMatch(csp, /upgrade-insecure-requests/);

  const headers = createSecurityHeaders(csp);
  assert.equal(headers["X-Content-Type-Options"], "nosniff");
  assert.match(headers["Permissions-Policy"], /microphone=\(self\)/);
  assert.match(headers["Strict-Transport-Security"], /max-age=31536000/);
});
