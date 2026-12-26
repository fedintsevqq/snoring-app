import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { createServer as createNetServer, request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createStaticServer } from "../scripts/serve.mjs";

async function listen(server: ReturnType<typeof createNetServer>) {
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (!address || typeof address === "string")
    throw new Error("No TCP address");
  return `http://127.0.0.1:${address.port}`;
}

function rawRequest(origin: string, path: string, method = "GET") {
  const url = new URL(origin);
  return new Promise<{
    status: number;
    body: string;
    headers: Record<string, string>;
  }>((resolve, reject) => {
    const req = request(
      {
        hostname: url.hostname,
        port: Number(url.port),
        path,
        method,
      },
      (response) => {
        const chunks: Buffer[] = [];
        response.on("data", (chunk: Buffer) => chunks.push(chunk));
        response.on("end", () =>
          resolve({
            status: response.statusCode ?? 0,
            body: Buffer.concat(chunks).toString(),
            headers: response.headers as Record<string, string>,
          }),
        );
      },
    );
    req.on("error", reject);
    req.end();
  });
}

test("static server sets headers, serves HEAD safely, and rejects write methods", async (t) => {
  const parent = await mkdtemp(join(tmpdir(), "xrapa-static-"));
  const root = join(parent, "public");
  await mkdir(root);
  await writeFile(join(root, "index.html"), "<main>private-night-log</main>");
  await writeFile(join(root, "worker.mjs"), "export {};");
  await writeFile(
    join(root, "runtime.wasm"),
    new Uint8Array([0, 97, 115, 109]),
  );
  await writeFile(
    join(root, "security-headers.json"),
    JSON.stringify({
      "Content-Security-Policy": "default-src 'self'; object-src 'none'",
      "X-Content-Type-Options": "nosniff",
      "Permissions-Policy": "microphone=(self), camera=()",
    }),
  );
  const server = await createStaticServer(root);
  const origin = await listen(server);
  t.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(parent, { recursive: true, force: true });
  });

  const get = await rawRequest(origin, "/");
  assert.equal(get.status, 200);
  assert.match(get.body, /private-night-log/);
  assert.equal(
    get.headers["content-length"],
    String(Buffer.byteLength("<main>private-night-log</main>")),
  );
  assert.equal(get.headers["x-content-type-options"], "nosniff");
  assert.match(get.headers["content-security-policy"], /object-src 'none'/);
  assert.match(get.headers["permissions-policy"], /microphone=\(self\)/);

  const head = await rawRequest(origin, "/", "HEAD");
  assert.equal(head.status, 200);
  assert.equal(head.body, "");
  assert.equal(
    head.headers["content-length"],
    String(Buffer.byteLength("<main>private-night-log</main>")),
  );

  assert.equal(
    (await rawRequest(origin, "/worker.mjs")).headers["content-type"],
    "text/javascript; charset=utf-8",
  );
  assert.equal(
    (await rawRequest(origin, "/runtime.wasm")).headers["content-type"],
    "application/wasm",
  );
  const post = await rawRequest(origin, "/", "POST");
  assert.equal(post.status, 405);
  assert.equal(post.headers.allow, "GET, HEAD");
  assert.doesNotMatch(post.body, /private-night-log/);
});

test("static server blocks encoded traversal, hidden paths, and symlink escapes", async (t) => {
  const parent = await mkdtemp(join(tmpdir(), "xrapa-static-paths-"));
  const root = join(parent, "public");
  await mkdir(root);
  await writeFile(join(root, "index.html"), "inside");
  await writeFile(join(parent, "secret.txt"), "outside-secret");
  await writeFile(join(root, ".env"), "hidden-secret");
  // Windows can create directory junctions without requiring elevated symlink privileges.
  // Both variants exercise the server's realpath containment check.
  const leakPath =
    process.platform === "win32" ? "/leak-dir/secret.txt" : "/leak.txt";
  if (process.platform === "win32") {
    await mkdir(join(parent, "outside"));
    await writeFile(join(parent, "outside", "secret.txt"), "outside-secret");
    await symlink(join(parent, "outside"), join(root, "leak-dir"), "junction");
  } else {
    await symlink(join(parent, "secret.txt"), join(root, "leak.txt"));
  }
  const server = await createStaticServer(root);
  const origin = await listen(server);
  t.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(parent, { recursive: true, force: true });
  });

  for (const path of ["/%2e%2e%2fsecret.txt", "/.env", leakPath]) {
    const response = await rawRequest(origin, path);
    assert.equal(response.status, 404, `Expected 404 for ${path}`);
    assert.doesNotMatch(response.body, /outside-secret|hidden-secret/);
  }

  const badEncoding = await rawRequest(origin, "/%E0%A4%A");
  assert.equal(badEncoding.status, 404);
});
