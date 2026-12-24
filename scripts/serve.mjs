import { createReadStream } from "node:fs";
import { createServer } from "node:http";
import {
  mkdir,
  open,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  stat,
} from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { randomUUID } from "node:crypto";

const contentTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
};
const fallbackSecurityHeaders = {
  "Content-Security-Policy":
    "default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'self' https://arena.ai https://*.arena.ai https://*.e2b.app; form-action 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; media-src 'self' blob:; connect-src 'self' blob:; worker-src 'self' blob:; manifest-src 'self'",
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Permissions-Policy":
    "camera=(), geolocation=(), microphone=(self), payment=(), usb=()",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "X-Content-Type-Options": "nosniff",
};
const CHUNK_BYTES = 8 * 1024 * 1024;
const MAX_UPLOAD_BYTES = 800 * 1024 * 1024;
const UPLOAD_IDLE_TIMEOUT_MS = 30 * 60_000;
const UPLOAD_ID_PATTERN = /^[a-f0-9-]{36}$/i;

function sendJson(response, statusCode, body, headers) {
  response.writeHead(statusCode, {
    ...headers,
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  response.end(JSON.stringify(body));
}

async function writeFully(handle, buffer) {
  let offset = 0;
  while (offset < buffer.length) {
    const { bytesWritten } = await handle.write(buffer, offset);
    if (!bytesWritten) throw new Error("Could not write uploaded data.");
    offset += bytesWritten;
  }
}

async function readSmallJson(request, maxBytes = 4096) {
  let text = "";
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > maxBytes) throw new Error("Request body is too large.");
    text += chunk.toString("utf8");
  }
  return JSON.parse(text || "{}");
}

async function handleUploadRequest(
  request,
  response,
  url,
  securityHeaders,
  uploads,
  uploadRoot,
  dataRoot,
) {
  const pathname = url.pathname;
  const method = request.method || "GET";
  if (method !== "POST") {
    sendJson(
      response,
      405,
      { error: "POST required." },
      { ...securityHeaders, Allow: "POST" },
    );
    return;
  }
  let requestOrigin;
  try {
    requestOrigin = new URL(request.headers.origin || "").host.toLowerCase();
  } catch {
    requestOrigin = "";
  }
  const forwardedHost = [
    request.headers["x-forwarded-host"],
    request.headers["x-original-host"],
  ]
    .flatMap((value) => (Array.isArray(value) ? value : [value]))
    .filter(Boolean)
    .map((value) => value.split(",")[0].trim().toLowerCase());
  const acceptedHosts = [request.headers.host, ...forwardedHost]
    .filter(Boolean)
    .map((value) => value.toLowerCase());
  if (!requestOrigin || !acceptedHosts.includes(requestOrigin)) {
    sendJson(
      response,
      403,
      { error: "Same-origin upload requests only." },
      securityHeaders,
    );
    return;
  }

  const startMatch = pathname.match(/^\/api\/(psg|model)-upload\/start$/);
  if (startMatch) {
    const uploadKind = startMatch[1];
    let body;
    try {
      body = await readSmallJson(request);
    } catch {
      sendJson(
        response,
        400,
        { error: "Could not read upload metadata." },
        securityHeaders,
      );
      return;
    }
    const size = Number(body.size);
    if (
      typeof body.filename !== "string" ||
      !body.filename.toLowerCase().endsWith(".zip") ||
      !Number.isSafeInteger(size) ||
      size < 22 ||
      size > MAX_UPLOAD_BYTES
    ) {
      sendJson(
        response,
        400,
        { error: "Choose a ZIP archive between 22 bytes and 800 MiB." },
        securityHeaders,
      );
      return;
    }
    const now = Date.now();
    const staleDirectories = [];
    for (const [previousId, previous] of uploads) {
      if (now - previous.lastActivityAt <= UPLOAD_IDLE_TIMEOUT_MS) continue;
      uploads.delete(previousId);
      staleDirectories.push(previous.directory);
    }
    await Promise.all(
      staleDirectories.map((directory) =>
        rm(directory, { recursive: true, force: true }),
      ),
    );
    if (uploads.size > 0) {
      sendJson(
        response,
        409,
        { error: "Another archive upload is already in progress." },
        securityHeaders,
      );
      return;
    }
    const id = randomUUID();
    const directory = resolve(uploadRoot, id);
    uploads.set(id, {
      kind: uploadKind,
      directory,
      expectedSize: size,
      receivedSize: 0,
      nextChunk: 0,
      totalChunks: Math.ceil(size / CHUNK_BYTES),
      lastActivityAt: now,
    });
    try {
      await mkdir(directory, { recursive: true });
    } catch (error) {
      uploads.delete(id);
      throw error;
    }
    sendJson(
      response,
      201,
      { uploadId: id, chunkBytes: CHUNK_BYTES },
      securityHeaders,
    );
    return;
  }

  const match = pathname.match(
    /^\/api\/(psg|model)-upload\/(chunk|finish|abort)$/,
  );
  const id = url.searchParams.get("uploadId") || "";
  const state = uploads.get(id);
  if (
    !match ||
    !UPLOAD_ID_PATTERN.test(id) ||
    !state ||
    state.kind !== match[1]
  ) {
    sendJson(
      response,
      404,
      { error: "Upload session not found." },
      securityHeaders,
    );
    return;
  }
  const action = match[2];
  state.lastActivityAt = Date.now();
  if (action === "abort") {
    await rm(state.directory, { recursive: true, force: true });
    uploads.delete(id);
    sendJson(response, 200, { ok: true }, securityHeaders);
    return;
  }
  if (action === "chunk") {
    const index = Number(url.searchParams.get("index"));
    const expectedChunkSize = Math.min(
      CHUNK_BYTES,
      state.expectedSize - state.receivedSize,
    );
    if (
      !Number.isSafeInteger(index) ||
      index !== state.nextChunk ||
      expectedChunkSize <= 0
    ) {
      sendJson(
        response,
        409,
        { error: "Unexpected chunk order." },
        securityHeaders,
      );
      return;
    }
    const chunkPath = resolve(state.directory, `${index}.part`);
    const handle = await open(chunkPath, "w");
    let received = 0;
    try {
      for await (const chunk of request) {
        received += chunk.length;
        if (received > expectedChunkSize)
          throw new Error("Chunk exceeds its allowed size.");
        await writeFully(handle, chunk);
      }
    } catch (error) {
      await handle.close();
      await rm(chunkPath, { force: true });
      sendJson(
        response,
        413,
        {
          error:
            error instanceof Error ? error.message : "Chunk upload failed.",
        },
        securityHeaders,
      );
      return;
    }
    await handle.close();
    if (received !== expectedChunkSize) {
      await rm(chunkPath, { force: true });
      sendJson(
        response,
        400,
        {
          error:
            "Chunk size does not match the expected size; retry this chunk.",
        },
        securityHeaders,
      );
      return;
    }
    state.receivedSize += received;
    state.nextChunk += 1;
    sendJson(
      response,
      200,
      { received: state.receivedSize, total: state.expectedSize },
      securityHeaders,
    );
    return;
  }

  if (
    state.receivedSize !== state.expectedSize ||
    state.nextChunk !== state.totalChunks
  ) {
    sendJson(
      response,
      409,
      { error: "The upload is incomplete." },
      securityHeaders,
    );
    return;
  }
  const destinationDirectory =
    state.kind === "model" ? resolve(dataRoot, "model-uploads") : dataRoot;
  const tempPath = resolve(dataRoot, `.${state.kind}-upload-${id}.zip.part`);
  const destinationName =
    state.kind === "model" ? "snore-v6.2-mac.zip" : "psg-prepared.zip";
  const destinationPath = resolve(destinationDirectory, destinationName);
  await mkdir(destinationDirectory, { recursive: true });
  let tempHandle;
  try {
    tempHandle = await open(tempPath, "w");
    for (let index = 0; index < state.totalChunks; index += 1) {
      const part = await readFile(resolve(state.directory, `${index}.part`));
      await writeFully(tempHandle, part);
    }
    await tempHandle.close();
    tempHandle = undefined;
    const archive = await open(tempPath, "r");
    const beginning = Buffer.alloc(4);
    const endLength = Math.min(state.expectedSize, 65_557);
    const ending = Buffer.alloc(endLength);
    await archive.read(beginning, 0, 4, 0);
    await archive.read(ending, 0, endLength, state.expectedSize - endLength);
    await archive.close();
    const beginsAsZip = beginning.subarray(0, 2).toString("hex") === "504b";
    const hasEndRecord = ending.indexOf(Buffer.from("504b0506", "hex")) >= 0;
    if (!beginsAsZip || !hasEndRecord)
      throw new Error(
        "The uploaded file does not look like a complete ZIP archive.",
      );
    await rename(tempPath, destinationPath);
  } catch (error) {
    if (tempHandle) await tempHandle.close().catch(() => {});
    await rm(tempPath, { force: true });
    sendJson(
      response,
      400,
      {
        error:
          error instanceof Error
            ? error.message
            : "Could not finalize the archive.",
      },
      securityHeaders,
    );
    return;
  }
  await rm(state.directory, { recursive: true, force: true });
  uploads.delete(id);
  sendJson(
    response,
    200,
    {
      ok: true,
      path:
        state.kind === "model"
          ? "training-data/model-uploads/snore-v6.2-mac.zip"
          : "training-data/psg-prepared.zip",
      bytes: state.expectedSize,
    },
    securityHeaders,
  );
}

export async function createStaticServer(
  rootDirectory = resolve("out"),
  dataDirectory = resolve("training-data"),
  { enableArchiveUploads = false } = {},
) {
  const root = await realpath(resolve(rootDirectory));
  const dataRoot = resolve(dataDirectory);
  const uploadRoot = resolve(dataRoot, ".psg-uploads");
  // Upload sessions live only in memory; after a process restart their part
  // files can no longer be resumed, so remove those transient leftovers.
  await rm(uploadRoot, { recursive: true, force: true });
  await mkdir(uploadRoot, { recursive: true });
  const oldFinalizationTemps = (await readdir(dataRoot)).filter((name) =>
    /^\.(?:psg|model)-upload-[a-f0-9-]{36}\.zip\.part$/i.test(name),
  );
  await Promise.all(
    oldFinalizationTemps.map((name) =>
      rm(resolve(dataRoot, name), { force: true }),
    ),
  );
  const uploads = new Map();
  let securityHeaders = fallbackSecurityHeaders;
  try {
    securityHeaders = JSON.parse(
      await readFile(resolve(root, "security-headers.json"), "utf8"),
    );
  } catch {
    console.warn(
      "Generated security headers unavailable; using strict fallback policy.",
    );
  }

  return createServer(async (request, response) => {
    const headers = { ...securityHeaders };
    try {
      const url = new URL(request.url || "/", "http://localhost");
      if (process.env.MODEL_UPLOAD_ONLY === "1" && url.pathname === "/") {
        url.pathname = "/model-upload";
      } else if (process.env.PSG_UPLOAD_ONLY === "1" && url.pathname === "/") {
        url.pathname = "/upload";
      }
      if (
        url.pathname.startsWith("/api/psg-upload/") ||
        url.pathname.startsWith("/api/model-upload/")
      ) {
        if (!enableArchiveUploads) {
          sendJson(
            response,
            404,
            { error: "Archive uploads are disabled." },
            headers,
          );
          return;
        }
        await handleUploadRequest(
          request,
          response,
          url,
          headers,
          uploads,
          uploadRoot,
          dataRoot,
        );
        return;
      }
      if (request.method !== "GET" && request.method !== "HEAD") {
        response.writeHead(405, {
          ...headers,
          Allow: "GET, HEAD",
          "Content-Type": "text/plain; charset=utf-8",
        });
        response.end(
          request.method === "HEAD" ? undefined : "Method not allowed",
        );
        return;
      }

      const urlPath = decodeURIComponent(url.pathname);
      const pathSegments = urlPath.split("/").filter(Boolean);
      if (
        pathSegments.some(
          (segment) =>
            segment === ".." || (segment.startsWith(".") && segment !== "."),
        )
      )
        throw new Error("Invalid path");
      let filePath = resolve(root, `.${urlPath}`);
      if (filePath !== root && !filePath.startsWith(root + sep))
        throw new Error("Invalid path");
      try {
        const htmlPath = `${filePath}.html`;
        if (!urlPath.endsWith("/") && (await stat(htmlPath)).isFile()) {
          filePath = htmlPath;
        } else if ((await stat(filePath)).isDirectory()) {
          filePath = resolve(filePath, "index.html");
        }
      } catch {
        if (!extname(filePath)) {
          const htmlPath = `${filePath}.html`;
          try {
            await stat(htmlPath);
            filePath = htmlPath;
          } catch {
            filePath = resolve(filePath, "index.html");
          }
        }
      }
      if (filePath !== root && !filePath.startsWith(root + sep))
        throw new Error("Invalid path");
      const realFilePath = await realpath(filePath);
      if (realFilePath !== root && !realFilePath.startsWith(root + sep))
        throw new Error("Invalid path");
      const fileStats = await stat(realFilePath);
      if (!fileStats.isFile()) throw new Error("Invalid file path");
      response.writeHead(200, {
        ...headers,
        "Content-Type":
          contentTypes[extname(filePath)] || "application/octet-stream",
        "Content-Length": String(fileStats.size),
        "Cache-Control": filePath.includes(`${sep}_next${sep}`)
          ? "public, max-age=31536000, immutable"
          : "no-cache",
      });
      if (request.method === "HEAD") {
        response.end();
        return;
      }
      const fileStream = createReadStream(realFilePath);
      fileStream.on("error", () => response.destroy());
      fileStream.pipe(response);
    } catch {
      if (response.headersSent) {
        response.destroy();
        return;
      }
      response.writeHead(404, {
        ...headers,
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-store",
      });
      response.end(request.method === "HEAD" ? undefined : "Not found");
    }
  });
}

export async function startServer() {
  const server = await createStaticServer(
    resolve("out"),
    resolve("training-data"),
    { enableArchiveUploads: process.env.ENABLE_ARCHIVE_UPLOADS === "1" },
  );
  const port = Number(process.env.PORT || 3000);
  server.listen(port, "0.0.0.0", () =>
    console.log(`ХрапаНет доступен на порту ${port}`),
  );
  return server;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  startServer().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
