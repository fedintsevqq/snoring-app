// Read-only gate for the installed official Chrome Stable on Ubuntu 24.04.
// Never change AppArmor, sysctls, package state, or launch without its sandbox.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstatSync, readFileSync } from "node:fs";

const chrome = "/opt/google/chrome/chrome";
const profile = "/etc/apparmor.d/chrome";
const packageName = "google-chrome-stable";
// The labels are fixed enums, not filesystem-derived strings.
const trustedParents = [
  ["root", "/"],
  ["opt", "/opt"],
  ["google", "/opt/google"],
  ["chrome", "/opt/google/chrome"],
  ["etc", "/etc"],
  ["apparmor", "/etc/apparmor.d"],
];
const parentCategories = ["lstat", "type", "uid", "mode"];
const parentStage = (location, category) =>
  `trusted-parent-metadata:${location}:${category}`;
const versionFormat = /^(\d+\.\d+\.\d+\.\d+)-\d+$/u;
const require = (condition) => {
  if (!condition) throw new Error("chrome-stable-host-unverified");
};

// Only fixed, internally assigned stage codes may enter the public summary.
const hostStages = new Set([
  "platform-uid",
  ...trustedParents.flatMap(([location]) =>
    parentCategories.map((category) => parentStage(location, category)),
  ),
  "chrome-executable-metadata",
  "apparmor-profile-metadata",
  "chrome-package-ownership",
  "chrome-package-version",
  "apparmor-profile-ownership",
  "apparmor-profile-policy",
  "apparmor-profile-checksum",
  "apparmor-enabled",
  "apparmor-userns-restriction",
  "apparmor-loaded-profile-read",
  "apparmor-loaded-profile-mode",
  "chrome-binary-version",
]);
const hostFailureStages = new WeakMap();
function atHostStage(stage, action) {
  try {
    return action();
  } catch {
    // Drop the original error entirely: it may contain paths or environment.
    const failure = new Error("chrome-stable-host-unverified");
    hostFailureStages.set(failure, stage);
    throw failure;
  }
}
export function chromeStableHostDiagnostic(error) {
  const stage = hostFailureStages.get(error);
  return hostStages.has(stage) ? stage : "unknown";
}

// Injectable only for deterministic tests; real caller always uses fixed paths
// and fixed executable argv. There is no shell or environment override.
export function verifyChromeStableHost({
  platform = process.platform,
  uid = process.getuid?.(),
  stat = lstatSync,
  read = (path) => readFileSync(path, "utf8"),
  execute = (file, args) =>
    execFileSync(file, args, {
      encoding: "utf8",
      timeout: 10000,
      maxBuffer: 1024 * 1024,
      stdio: ["ignore", "pipe", "pipe"],
    }),
  hosted = process.env.GITHUB_ACTIONS === "true",
} = {}) {
  const trusted = (path, directory) => {
    const record = stat(path);
    require(
      record.uid === 0 &&
        (record.mode & 0o022) === 0 &&
        (directory ? record.isDirectory() : record.isFile()),
    );
  };
  atHostStage("platform-uid", () =>
    require(platform === "linux" && Number.isInteger(uid) && uid > 0),
  );
  for (const [location, path] of trustedParents) {
    const record = atHostStage(parentStage(location, "lstat"), () =>
      stat(path),
    );
    atHostStage(parentStage(location, "type"), () =>
      require(record.isDirectory()),
    );
    atHostStage(parentStage(location, "uid"), () => require(record.uid === 0));
    atHostStage(parentStage(location, "mode"), () =>
      require((record.mode & 0o022) === 0),
    );
  }
  atHostStage("chrome-executable-metadata", () => trusted(chrome, false));
  atHostStage("apparmor-profile-metadata", () => trusted(profile, false));
  const query = (...args) => execute("/usr/bin/dpkg-query", args).trim();
  atHostStage("chrome-package-ownership", () =>
    require(query("-S", chrome) === `${packageName}: ${chrome}`),
  );
  const { packageVersion, version } = atHostStage(
    "chrome-package-version",
    () => {
      const [status, packageVersion] = query(
        "-W",
        "-f=${db:Status-Status}\t${Version}",
        packageName,
      ).split("\t");
      const version = versionFormat.exec(packageVersion ?? "")?.[1];
      require(status === "installed" && !!version);
      return { packageVersion, version };
    },
  );
  atHostStage("apparmor-profile-ownership", () =>
    require(query("-S", profile) === `apparmor: ${profile}`),
  );
  const profileText = atHostStage("apparmor-profile-policy", () => {
    const profileText = read(profile);
    // The documented Ubuntu profile attaches to this exact executable. Accept the
    // named and unnamed official forms; never accept an arbitrary path or fallback.
    const policy = profileText.replace(/#[^\n]*/gu, "");
    require(
      /^\s*(?:profile\s+chrome\s+)?\/opt\/google\/chrome\/chrome\s+flags=\(unconfined\)\s*\{[^}]*^\s*userns\s*,\s*$/mu.test(
        policy,
      ),
    );
    require(!/\bdeny\s+userns\b/u.test(policy));
    return profileText;
  });
  atHostStage("apparmor-profile-checksum", () => {
    const conffiles = query("-W", "-f=${Conffiles}", "apparmor");
    const checksum =
      /^\s*\/etc\/apparmor\.d\/chrome\s+([0-9a-f]{32})(?:\s|$)/mu.exec(
        conffiles,
      )?.[1];
    if (checksum)
      require(createHash("md5").update(profileText).digest("hex") === checksum);
  });
  atHostStage("apparmor-enabled", () =>
    require(read("/sys/module/apparmor/parameters/enabled").trim() === "Y"),
  );
  atHostStage("apparmor-userns-restriction", () =>
    require(
      read("/proc/sys/kernel/apparmor_restrict_unprivileged_userns").trim() ===
        "1",
    ),
  );
  const loaded = atHostStage("apparmor-loaded-profile-read", () => {
    try {
      return read("/sys/kernel/security/apparmor/profiles");
    } catch {
      require(hosted);
      // Existing kernel profile list, read-only on the authorized hosted job.
      // Do not load, edit or disable a security profile to satisfy this gate.
      return execute("/usr/bin/sudo", [
        "-n",
        "/usr/bin/cat",
        "/sys/kernel/security/apparmor/profiles",
      ]);
    }
  });
  const mode = atHostStage("apparmor-loaded-profile-mode", () => {
    const mode =
      /^(?:chrome|\/opt\/google\/chrome\/chrome) \((enforce|unconfined)\)$/mu.exec(
        loaded,
      )?.[1];
    require(!!mode);
    return mode;
  });
  // Only after file, package, and profile provenance checks execute --version.
  atHostStage("chrome-binary-version", () =>
    require(
      execute(chrome, ["--version"]).trim() === `Google Chrome ${version}`,
    ),
  );
  return {
    package: packageName,
    packageVersion,
    binaryVersion: version,
    rootOwnedNonWritable: true,
    packageOwned: true,
    existingProfile: true,
    profileLoaded: true,
    profileMode: mode,
    usernsAllowedByProfile: true,
    systemUsernsRestrictionEnabled: true,
  };
}

// Chrome's own internal page is a separate, read-only runtime oracle. Its
// adequacy calculation requires both a first-layer sandbox and seccomp-BPF.
// Do not return or log page contents, command lines or system details.
export async function verifyActualSandbox(browser) {
  const context = await browser.newContext({
    locale: "en-US",
    serviceWorkers: "block",
    permissions: [],
    acceptDownloads: false,
  });
  let blocked = 0;
  try {
    await context.route("**/*", async (route) => {
      if (new URL(route.request().url()).protocol === "chrome:")
        await route.continue();
      else {
        blocked++;
        await route.abort("blockedbyclient");
      }
    });
    const page = await context.newPage();
    await page.goto("chrome://sandbox", { timeout: 7500 });
    await page
      .getByText("You are adequately sandboxed.", { exact: true })
      .waitFor({ state: "visible", timeout: 7500 });
    require(
      !(await page
        .getByText("You are not adequately sandboxed!", { exact: true })
        .isVisible()) && blocked === 0,
    );
    return true;
  } finally {
    await context.close();
  }
}
