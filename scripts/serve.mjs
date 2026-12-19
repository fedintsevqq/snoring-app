import { createServer } from "node:http";
import { readFile, realpath, stat } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";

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

export async function createStaticServer(rootDirectory = resolve("out")) {
  const root = await realpath(resolve(rootDirectory));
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

    try {
      const urlPath = decodeURIComponent(
        new URL(request.url || "/", "http://localhost").pathname,
      );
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
        if ((await stat(filePath)).isDirectory())
          filePath = resolve(filePath, "index.html");
      } catch {
        if (!extname(filePath)) filePath = resolve(filePath, "index.html");
      }
      if (filePath !== root && !filePath.startsWith(root + sep))
        throw new Error("Invalid path");
      const realFilePath = await realpath(filePath);
      if (realFilePath !== root && !realFilePath.startsWith(root + sep))
        throw new Error("Invalid path");
      const body = await readFile(realFilePath);
      response.writeHead(200, {
        ...headers,
        "Content-Type":
          contentTypes[extname(filePath)] || "application/octet-stream",
        "Cache-Control": filePath.includes(`${sep}_next${sep}`)
          ? "public, max-age=31536000, immutable"
          : "no-cache",
      });
      response.end(request.method === "HEAD" ? undefined : body);
    } catch {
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
  const server = await createStaticServer();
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
