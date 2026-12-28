// Build-time only: imported by next.config, never by client code.
import { execFileSync } from "node:child_process";
import { closeSync, constants, fstatSync, openSync, readSync } from "node:fs";
import { isAbsolute } from "node:path";

const OFFICIAL_REPOSITORY = "fedintsevqq/snoring-app";
// A large or missing event fails closed. Never read arbitrary-sized payloads.
const MAX_EVENT_BYTES = 1024 * 1024;

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

// JSON.parse validates the grammar, but silently keeps the last value for
// duplicate keys. On that same validated, size-bounded text, scan string tokens
// and object scopes iteratively. Decode key tokens with JSON.parse so escaped
// names (including surrogate pairs) compare exactly as the parsed object does.
// Never match key names inside string values; separate objects have separate sets.
function hasUniqueJsonKeys(text: string): boolean {
  const scopes: Array<Set<string> | null> = [];
  for (let i = 0; i < text.length; i++) {
    switch (text[i]) {
      case "{":
        scopes.push(new Set());
        break;
      case "[":
        scopes.push(null);
        break;
      case "}":
      case "]":
        scopes.pop();
        break;
      case '"': {
        const start = i;
        while (++i < text.length) {
          if (text[i] === "\\") i++;
          else if (text[i] === '"') break;
        }
        let next = i + 1;
        while (
          next < text.length &&
          (text[next] === " " ||
            text[next] === "\t" ||
            text[next] === "\r" ||
            text[next] === "\n")
        )
          next++;
        if (text[next] !== ":") break;
        const keys = scopes.at(-1);
        const key: string = JSON.parse(text.slice(start, i + 1));
        if (!keys || keys.has(key)) return false;
        keys.add(key);
        break;
      }
    }
  }
  return true;
}

function isPublicRepositoryEvent(path: string | undefined): boolean {
  if (!path || !isAbsolute(path)) return false;
  // Nonblocking open and regular-file-only checks avoid device/FIFO reads.
  const fd = openSync(
    path,
    constants.O_RDONLY |
      (constants.O_NONBLOCK ?? 0) |
      (constants.O_NOFOLLOW ?? 0),
  );
  try {
    const metadata = fstatSync(fd);
    if (
      !metadata.isFile() ||
      metadata.size < 1 ||
      metadata.size > MAX_EVENT_BYTES
    )
      return false;
    // Bound the actual read too, not only the pre-read stat, so growth while
    // reading cannot increase allocation. A changed size fails closed.
    const bytes = Buffer.alloc(metadata.size + 1);
    let read = 0;
    while (read < bytes.length) {
      const count = readSync(fd, bytes, read, bytes.length - read, read);
      if (count === 0) break;
      read += count;
    }
    if (read !== metadata.size) return false;
    const text = new TextDecoder("utf-8", { fatal: true }).decode(
      bytes.subarray(0, read),
    );
    const event: unknown = JSON.parse(text);
    if (!hasUniqueJsonKeys(text)) return false;
    if (
      !record(event) ||
      !Object.hasOwn(event, "repository") ||
      !record(event.repository)
    )
      return false;
    const repo = event.repository;
    // Only the pinned repository and explicit public visibility are accepted;
    // an optional contradictory visibility field invalidates the event too.
    return (
      Object.hasOwn(repo, "full_name") &&
      repo.full_name === OFFICIAL_REPOSITORY &&
      Object.hasOwn(repo, "private") &&
      repo.private === false &&
      (!Object.hasOwn(repo, "visibility") || repo.visibility === "public")
    );
  } finally {
    closeSync(fd);
  }
}

function cleanCheckoutRevision(): string {
  const head = execFileSync("git", ["rev-parse", "HEAD"], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
    timeout: 2000,
  }).trim();
  // Tracked and untracked non-ignored changes invalidate the label. Build
  // assets are ignored; this is source provenance, not artifact integrity.
  const changes = execFileSync(
    "git",
    ["status", "--porcelain", "--untracked-files=normal"],
    {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 2000,
    },
  );
  if (changes !== "") throw new Error("Source checkout is not clean.");
  return head;
}

// Official public-repository CI event metadata only. This identifies source revision, not
// a signed artifact or proof of integrity. Local / PR merge builds are unknown.
export function officialBuildRevision(
  env: Readonly<Record<string, string | undefined>> = process.env,
  readCleanCheckout = cleanCheckoutRevision,
): string {
  const sha = env.GITHUB_SHA;
  if (
    env.GITHUB_ACTIONS !== "true" ||
    env.GITHUB_SERVER_URL !== "https://github.com" ||
    env.GITHUB_REPOSITORY !== OFFICIAL_REPOSITORY ||
    !["push", "workflow_dispatch", "release"].includes(
      env.GITHUB_EVENT_NAME ?? "",
    ) ||
    !sha ||
    sha.length !== 40 ||
    !/^[0-9a-f]{40}$/.test(sha)
  )
    return "unknown";
  try {
    if (!isPublicRepositoryEvent(env.GITHUB_EVENT_PATH)) return "unknown";
    return readCleanCheckout() === sha ? sha : "unknown";
  } catch {
    return "unknown";
  }
}
