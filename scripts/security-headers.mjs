import { createHash } from "node:crypto";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const root = resolve("out");

export function collectInlineScriptHashes(html) {
  const hashes = new Set();
  const scriptPattern = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
  for (const match of html.matchAll(scriptPattern)) {
    const attributes = match[1] ?? "";
    if (/(?:^|\s)src\s*(?:=|\s|$)/i.test(attributes)) continue;
    const type = attributes.match(
      /\btype\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i,
    );
    const scriptType = (
      type?.[1] ??
      type?.[2] ??
      type?.[3] ??
      ""
    ).toLowerCase();
    if (
      scriptType &&
      scriptType !== "module" &&
      !/^(?:text|application)\/(?:java|ecma)script$/.test(scriptType)
    )
      continue;
    const hash = createHash("sha256")
      .update(match[2] ?? "")
      .digest("base64");
    hashes.add(`'sha256-${hash}'`);
  }
  return [...hashes].sort();
}

export function createCsp(scriptHashes, { desktop = false } = {}) {
  // ONNX Runtime Web's WASM backend requires the narrowly scoped wasm-eval
  // source; this does not enable JavaScript eval or inline scripts.
  const scripts = ["'self'", "'wasm-unsafe-eval'", ...scriptHashes].join(" ");
  const assetSources = desktop ? " asset: http://asset.localhost" : "";
  const connectSources = desktop
    ? "'self' blob: ipc: http://ipc.localhost"
    : "'self' blob:";
  const directives = [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    desktop
      ? "frame-ancestors 'none'"
      : "frame-ancestors 'self' https://arena.ai https://*.arena.ai https://*.e2b.app",
    "form-action 'self'",
    `script-src ${scripts}`,
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' data: blob:${assetSources}`,
    `font-src 'self' data:${assetSources}`,
    `media-src 'self' blob:${assetSources}`,
    `connect-src ${connectSources}`,
    "worker-src 'self' blob:",
    "manifest-src 'self'",
  ];
  if (!desktop) directives.push("upgrade-insecure-requests");
  return directives.join("; ");
}

export function createSecurityHeaders(csp) {
  return {
    "Content-Security-Policy": csp,
    "Cross-Origin-Opener-Policy": "same-origin",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Permissions-Policy":
      "camera=(), geolocation=(), microphone=(self), payment=(), usb=()",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Strict-Transport-Security": "max-age=31536000",
    "X-Content-Type-Options": "nosniff",
  };
}

async function htmlFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const nested = await Promise.all(
    entries.map(async (entry) => {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) return htmlFiles(path);
      return entry.isFile() && entry.name.endsWith(".html") ? [path] : [];
    }),
  );
  return nested.flat();
}

export async function writeSecurityArtifacts(outputDirectory = root) {
  const files = await htmlFiles(outputDirectory);
  if (files.length === 0) {
    throw new Error(`No exported HTML files found in ${outputDirectory}`);
  }
  const hashes = new Set();
  for (const file of files) {
    const html = await readFile(file, "utf8");
    collectInlineScriptHashes(html).forEach((hash) => hashes.add(hash));
  }
  const sortedHashes = [...hashes].sort();
  const webCsp = createCsp(sortedHashes);
  const desktopCsp = createCsp(sortedHashes, { desktop: true });
  const headers = createSecurityHeaders(webCsp);
  const headerText = [
    "/*",
    ...Object.entries(headers).map(([name, value]) => `  ${name}: ${value}`),
    "",
  ].join("\n");

  await Promise.all([
    writeFile(join(outputDirectory, "_headers"), headerText),
    writeFile(
      join(outputDirectory, "security-headers.json"),
      `${JSON.stringify(headers, null, 2)}\n`,
    ),
    writeFile(
      resolve("src-tauri/security.generated.conf.json"),
      `${JSON.stringify(
        {
          build: {
            // Static assets are built once and supplied by the release workflow.
            // An empty hook avoids shell-specific quoting and skips a redundant rebuild.
            beforeBuildCommand: "",
          },
          app: { security: { csp: desktopCsp } },
        },
        null,
        2,
      )}\n`,
    ),
  ]);
  console.log(
    `Generated security headers for ${files.length} static pages (${sortedHashes.length} inline script hashes).`,
  );
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  writeSecurityArtifacts().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
