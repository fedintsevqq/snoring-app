import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { get } from "node:https";
import { readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { test } from "node:test";
import { createHttpsLoopback } from "./https-loopback.mjs";

const tempEntries = async () =>
  (await readdir(tmpdir()))
    .filter((name) => name.startsWith("xrapa-responsive-tls-"))
    .sort();
test("QA HTTPS loopback retains CSP and deletes ephemeral test key immediately", async () => {
  const before = await tempEntries();
  const policy =
    "default-src 'self'; script-src 'self'; upgrade-insecure-requests";
  const handler = createServer((_req, res) => {
    res.setHeader("Content-Security-Policy", policy);
    res.end("synthetic");
  });
  const server = await createHttpsLoopback(handler);
  assert.deepEqual(await tempEntries(), before);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const addr = server.address();
    assert.equal(addr.address, "127.0.0.1");
    const result = await new Promise((resolve, reject) => {
      // This test accepts only the unique ephemeral loopback certificate.
      const req = get(
        {
          hostname: "127.0.0.1",
          port: addr.port,
          path: "/",
          rejectUnauthorized: false,
        },
        (res) => {
          const san = res.socket.getPeerCertificate().subjectaltname;
          let body = "";
          res.setEncoding("utf8");
          res.on("data", (chunk) => (body += chunk));
          res.on("end", () =>
            resolve({ san, body, csp: res.headers["content-security-policy"] }),
          );
        },
      );
      req.on("error", reject);
    });
    assert.deepEqual(result, {
      san: "IP Address:127.0.0.1",
      body: "synthetic",
      csp: policy,
    });
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
  assert.deepEqual(await tempEntries(), before);
});
