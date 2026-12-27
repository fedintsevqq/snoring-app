import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:https";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { existsSync } from "node:fs";

// Hosted Windows runners already have Git for Windows, whose OpenSSL may
// live outside the PowerShell/npm PATH. Resolve that installed copy without
// downloading or installing anything. Every candidate must pass `version`.
function findOpenSsl() {
  const candidates = ["openssl"];
  if (process.platform === "win32") {
    const gitRoots = [];
    try {
      const execPath = execFileSync("git", ["--exec-path"], {
        encoding: "utf8",
        timeout: 5000,
        windowsHide: true,
      }).trim();
      gitRoots.push(dirname(dirname(dirname(execPath))));
    } catch {
      /* Git may not be installed; PATH may still contain OpenSSL. */
    }
    for (const base of [
      process.env.ProgramFiles,
      process.env.ProgramW6432,
      process.env["ProgramFiles(x86)"],
    ])
      if (base) gitRoots.push(join(base, "Git"));
    for (const root of new Set(gitRoots))
      for (const rel of [
        ["usr", "bin", "openssl.exe"],
        ["mingw64", "bin", "openssl.exe"],
        ["mingw32", "bin", "openssl.exe"],
      ]) {
        const candidate = join(root, ...rel);
        if (existsSync(candidate)) candidates.push(candidate);
      }
  }
  for (const candidate of candidates) {
    try {
      execFileSync(candidate, ["version"], {
        stdio: "ignore",
        timeout: 5000,
        windowsHide: true,
      });
      return candidate;
    } catch {
      /* try only known installed alternatives */
    }
  }
  throw new Error(
    "Responsive QA requires an installed OpenSSL CLI (PATH or Git for Windows)",
  );
}

/** Serve the actual generated security headers over HTTPS. The ephemeral test
 * key lives in a private OS temp directory just until the TLS server reads it.
 * No production policy changes, committed key, or external host are needed. */
export async function createHttpsLoopback(staticServer) {
  const handlers = staticServer.listeners("request");
  if (handlers.length !== 1)
    throw new Error("Expected one static HTTP handler");
  const directory = await mkdtemp(join(tmpdir(), "xrapa-responsive-tls-"));
  try {
    const keyFile = join(directory, "key.pem");
    const certFile = join(directory, "cert.pem");
    const configFile = join(directory, "openssl.cnf");
    await writeFile(
      configFile,
      `[req]\nprompt=no\ndistinguished_name=dn\nx509_extensions=ext\n[dn]\nCN=127.0.0.1\n[ext]\nsubjectAltName=IP:127.0.0.1\nbasicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\n`,
      { mode: 0o600 },
    );
    try {
      execFileSync(
        findOpenSsl(),
        [
          "req",
          "-x509",
          "-newkey",
          "rsa:2048",
          "-nodes",
          "-days",
          "1",
          "-config",
          configFile,
          "-keyout",
          keyFile,
          "-out",
          certFile,
        ],
        { stdio: "ignore", timeout: 15_000, windowsHide: true },
      );
    } catch (error) {
      throw new Error(
        "Responsive QA requires an OpenSSL CLI to create a fresh loopback-only certificate",
        { cause: error },
      );
    }
    return createServer(
      {
        key: await readFile(keyFile),
        cert: await readFile(certFile),
        minVersion: "TLSv1.2",
      },
      handlers[0],
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
