import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, test } from "node:test";
import { createStaticServer } from "../scripts/serve.mjs";

const roots: string[] = [];
const servers: Server[] = [];

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map(
      (server) =>
        new Promise<void>((resolve) => {
          server.closeAllConnections();
          server.close(() => resolve());
        }),
    ),
  );
  await Promise.all(
    roots.splice(0).map((root) => rm(root, { recursive: true, force: true })),
  );
});

test("archive uploads are disabled by default", async () => {
  const root = await mkdtemp(join(tmpdir(), "archive-upload-disabled-"));
  roots.push(root);
  const staticRoot = join(root, "static");
  await mkdir(staticRoot);
  const server = await createStaticServer(
    staticRoot,
    join(root, "training-data"),
  );
  servers.push(server);
  await new Promise<void>((resolve) =>
    server.listen(0, "127.0.0.1", () => resolve()),
  );
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const origin = `http://127.0.0.1:${address.port}`;
  const response = await fetch(`${origin}/api/psg-upload/start`, {
    method: "POST",
    headers: { Origin: origin, "Content-Type": "application/json" },
    body: JSON.stringify({ filename: "archive.zip", size: 22 }),
  });
  assert.equal(response.status, 404);
  assert.match((await response.json()).error, /disabled/);
});

test("a server restart removes incomplete upload parts whose in-memory sessions were lost", async () => {
  const root = await mkdtemp(join(tmpdir(), "psg-upload-restart-test-"));
  roots.push(root);
  const staticRoot = join(root, "static");
  const dataRoot = join(root, "training-data");
  await mkdir(staticRoot);
  const firstServer = await createStaticServer(staticRoot, dataRoot, {
    enableArchiveUploads: true,
  });
  servers.push(firstServer);
  await new Promise<void>((resolve) =>
    firstServer.listen(0, "127.0.0.1", () => resolve()),
  );
  const firstAddress = firstServer.address();
  assert.ok(firstAddress && typeof firstAddress !== "string");
  const firstOrigin = `http://127.0.0.1:${firstAddress.port}`;
  const startResponse = await fetch(`${firstOrigin}/api/psg-upload/start`, {
    method: "POST",
    headers: { Origin: firstOrigin, "Content-Type": "application/json" },
    body: JSON.stringify({ filename: "night.zip", size: 22 }),
  });
  assert.equal(startResponse.status, 201);
  const { uploadId } = (await startResponse.json()) as { uploadId: string };
  await firstServer.closeAllConnections();
  await new Promise<void>((resolve) => firstServer.close(() => resolve()));
  await mkdir(dataRoot, { recursive: true });
  const finalizationTemp = join(
    dataRoot,
    ".psg-upload-00000000-0000-0000-0000-000000000000.zip.part",
  );
  await writeFile(finalizationTemp, "partial archive");

  const restartedServer = await createStaticServer(staticRoot, dataRoot, {
    enableArchiveUploads: true,
  });
  servers.push(restartedServer);
  await new Promise<void>((resolve) =>
    restartedServer.listen(0, "127.0.0.1", () => resolve()),
  );
  const restartedAddress = restartedServer.address();
  assert.ok(restartedAddress && typeof restartedAddress !== "string");
  const restartedOrigin = `http://127.0.0.1:${restartedAddress.port}`;
  await assert.rejects(readFile(finalizationTemp), { code: "ENOENT" });
  const staleChunk = await fetch(
    `${restartedOrigin}/api/psg-upload/chunk?uploadId=${uploadId}&index=0`,
    {
      method: "POST",
      headers: {
        Origin: restartedOrigin,
        "Content-Type": "application/octet-stream",
      },
      body: Buffer.alloc(22),
    },
  );
  assert.equal(staleChunk.status, 404);
});

test("a second tab cannot silently abort an active archive upload", async () => {
  const root = await mkdtemp(join(tmpdir(), "psg-upload-concurrent-test-"));
  roots.push(root);
  const staticRoot = join(root, "static");
  const dataRoot = join(root, "training-data");
  await mkdir(staticRoot);
  const server = await createStaticServer(staticRoot, dataRoot, {
    enableArchiveUploads: true,
  });
  servers.push(server);
  await new Promise<void>((resolve) =>
    server.listen(0, "127.0.0.1", () => resolve()),
  );
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const origin = `http://127.0.0.1:${address.port}`;
  const start = () =>
    fetch(`${origin}/api/psg-upload/start`, {
      method: "POST",
      headers: { Origin: origin, "Content-Type": "application/json" },
      body: JSON.stringify({ filename: "night.zip", size: 22 }),
    });
  const [firstStart, concurrentStart] = await Promise.all([start(), start()]);
  const starts = [firstStart, concurrentStart];
  assert.deepEqual(
    starts.map((response) => response.status).sort(),
    [201, 409],
  );
  const activeStart = starts.find((response) => response.status === 201)!;
  const { uploadId } = (await activeStart.json()) as { uploadId: string };

  const secondStart = await start();
  assert.equal(secondStart.status, 409);
  assert.match((await secondStart.json()).error, /already in progress/);

  const zip = Buffer.concat([
    Buffer.from("504b0304", "hex"),
    Buffer.alloc(14),
    Buffer.from("504b0506", "hex"),
  ]);
  const chunkResponse = await fetch(
    `${origin}/api/psg-upload/chunk?uploadId=${uploadId}&index=0`,
    {
      method: "POST",
      headers: { Origin: origin, "Content-Type": "application/octet-stream" },
      body: zip,
    },
  );
  assert.equal(chunkResponse.status, 200);
  const finishResponse = await fetch(
    `${origin}/api/psg-upload/finish?uploadId=${uploadId}`,
    {
      method: "POST",
      headers: { Origin: origin, "Content-Type": "application/json" },
      body: "{}",
    },
  );
  assert.equal(finishResponse.status, 200);
  assert.deepEqual(await readFile(join(dataRoot, "psg-prepared.zip")), zip);
});

test("PSG upload API accepts a same-origin ZIP and saves it only in the data directory", async () => {
  const root = await mkdtemp(join(tmpdir(), "psg-upload-test-"));
  roots.push(root);
  const staticRoot = join(root, "static");
  const dataRoot = join(root, "training-data");
  await mkdir(staticRoot);
  const server = await createStaticServer(staticRoot, dataRoot, {
    enableArchiveUploads: true,
  });
  servers.push(server);
  await new Promise<void>((resolve) =>
    server.listen(0, "127.0.0.1", () => resolve()),
  );
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const origin = `http://127.0.0.1:${address.port}`;
  const chunkSize = 8 * 1024 * 1024;
  const zip = Buffer.concat([
    Buffer.from("504b0304", "hex"),
    Buffer.alloc(chunkSize + 14),
    Buffer.from("504b0506", "hex"),
    Buffer.alloc(18),
  ]);

  const startResponse = await fetch(`${origin}/api/psg-upload/start`, {
    method: "POST",
    headers: { Origin: origin, "Content-Type": "application/json" },
    body: JSON.stringify({
      filename: "psg-prepared (1).zip",
      size: zip.length,
    }),
  });
  assert.equal(startResponse.status, 201);
  const { uploadId } = (await startResponse.json()) as { uploadId: string };
  for (let index = 0, offset = 0; offset < zip.length; index += 1) {
    const chunk = zip.subarray(
      offset,
      Math.min(zip.length, offset + chunkSize),
    );
    const chunkResponse = await fetch(
      `${origin}/api/psg-upload/chunk?uploadId=${uploadId}&index=${index}`,
      {
        method: "POST",
        headers: { Origin: origin, "Content-Type": "application/octet-stream" },
        body: chunk,
      },
    );
    assert.equal(chunkResponse.status, 200);
    offset += chunk.length;
  }
  const finishResponse = await fetch(
    `${origin}/api/psg-upload/finish?uploadId=${uploadId}`,
    {
      method: "POST",
      headers: { Origin: origin, "Content-Type": "application/json" },
      body: "{}",
    },
  );
  assert.equal(finishResponse.status, 200);
  assert.deepEqual(await readFile(join(dataRoot, "psg-prepared.zip")), zip);
});

test("AST model upload API stores a ZIP in the ignored model-uploads workspace", async () => {
  const root = await mkdtemp(join(tmpdir(), "model-upload-test-"));
  roots.push(root);
  const staticRoot = join(root, "static");
  const dataRoot = join(root, "training-data");
  await mkdir(staticRoot);
  const server = await createStaticServer(staticRoot, dataRoot, {
    enableArchiveUploads: true,
  });
  servers.push(server);
  await new Promise<void>((resolve) =>
    server.listen(0, "127.0.0.1", () => resolve()),
  );
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const origin = `http://127.0.0.1:${address.port}`;
  const zip = Buffer.concat([
    Buffer.from("504b0304", "hex"),
    Buffer.alloc(14),
    Buffer.from("504b0506", "hex"),
    Buffer.alloc(18),
  ]);
  const startResponse = await fetch(`${origin}/api/model-upload/start`, {
    method: "POST",
    headers: { Origin: origin, "Content-Type": "application/json" },
    body: JSON.stringify({ filename: "snore-v6.2-mac.zip", size: zip.length }),
  });
  assert.equal(startResponse.status, 201);
  const { uploadId } = (await startResponse.json()) as { uploadId: string };
  const chunkResponse = await fetch(
    `${origin}/api/model-upload/chunk?uploadId=${uploadId}&index=0`,
    {
      method: "POST",
      headers: { Origin: origin, "Content-Type": "application/octet-stream" },
      body: zip,
    },
  );
  assert.equal(chunkResponse.status, 200);
  const finishResponse = await fetch(
    `${origin}/api/model-upload/finish?uploadId=${uploadId}`,
    {
      method: "POST",
      headers: { Origin: origin, "Content-Type": "application/json" },
      body: "{}",
    },
  );
  assert.equal(finishResponse.status, 200);
  assert.deepEqual(
    await readFile(join(dataRoot, "model-uploads", "snore-v6.2-mac.zip")),
    zip,
  );
  assert.match((await finishResponse.json()).path, /model-uploads/);
});

test("PSG upload API rejects uploads from a different origin", async () => {
  const root = await mkdtemp(join(tmpdir(), "psg-upload-origin-test-"));
  roots.push(root);
  const staticRoot = join(root, "static");
  await mkdir(staticRoot);
  const server = await createStaticServer(
    staticRoot,
    join(root, "training-data"),
    { enableArchiveUploads: true },
  );
  servers.push(server);
  await new Promise<void>((resolve) =>
    server.listen(0, "127.0.0.1", () => resolve()),
  );
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const response = await fetch(
    `http://127.0.0.1:${address.port}/api/psg-upload/start`,
    {
      method: "POST",
      headers: {
        Origin: "https://attacker.invalid",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ filename: "psg-prepared.zip", size: 22 }),
    },
  );
  assert.equal(response.status, 403);
});
