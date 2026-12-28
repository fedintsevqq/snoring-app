import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import {
  chromeStableHostDiagnostic,
  verifyChromeStableHost,
  verifyActualSandbox,
} from "./chrome-stable.mjs";

const chrome = "/opt/google/chrome/chrome";
const profile = "/etc/apparmor.d/chrome";
const kernelProfiles = "/sys/kernel/security/apparmor/profiles";
const policy = `abi <abi/4.0>,\ninclude <tunables/global>\nprofile chrome ${chrome} flags=(unconfined) {\n  userns,\n  include if exists <local/chrome>\n}\n`;
const conffileMD5 = createHash("md5").update(policy).digest("hex");
function fixture(overrides = {}) {
  const commands = [];
  const reads = [];
  const config = {
    platform: "linux",
    uid: 1001,
    hosted: true,
    stat(path) {
      const file = [chrome, profile].includes(path);
      return {
        uid: 0,
        mode: 0o755,
        isDirectory: () => !file,
        isFile: () => file,
      };
    },
    read(path) {
      reads.push(path);
      if (path === profile) return policy;
      if (path === "/sys/module/apparmor/parameters/enabled") return "Y\n";
      if (path === "/proc/sys/kernel/apparmor_restrict_unprivileged_userns")
        return "1\n";
      if (path === kernelProfiles)
        return "some-profile (enforce)\nchrome (unconfined)\n";
      throw new Error("unexpected read");
    },
    execute(file, args) {
      commands.push([file, args]);
      if (file === chrome) {
        assert.deepEqual(args, ["--version"]);
        return "Google Chrome 158.0.8127.88\n";
      }
      if (file === "/usr/bin/sudo") {
        assert.deepEqual(args, ["-n", "/usr/bin/cat", kernelProfiles]);
        return "chrome (unconfined)\n";
      }
      assert.equal(file, "/usr/bin/dpkg-query");
      if (args[0] === "-S")
        return args[1] === chrome
          ? `google-chrome-stable: ${chrome}`
          : `apparmor: ${profile}`;
      if (args[0] === "-W" && args[2] === "google-chrome-stable")
        return "installed\t158.0.8127.88-1";
      if (args[0] === "-W" && args[2] === "apparmor")
        return `${profile} ${conffileMD5}`;
      throw new Error("unexpected command");
    },
  };
  return {
    config: { ...config, ...overrides },
    defaults: config,
    commands,
    reads,
  };
}

test("host gate checks exact installed package, profile, restriction and version before reporting", () => {
  const f = fixture();
  assert.deepEqual(verifyChromeStableHost(f.config), {
    package: "google-chrome-stable",
    packageVersion: "158.0.8127.88-1",
    binaryVersion: "158.0.8127.88",
    rootOwnedNonWritable: true,
    packageOwned: true,
    existingProfile: true,
    profileLoaded: true,
    profileMode: "unconfined",
    usernsAllowedByProfile: true,
    systemUsernsRestrictionEnabled: true,
  });
  assert.deepEqual(f.commands.at(-1), [chrome, ["--version"]]);
  assert.equal(
    f.commands.some(([file]) => file === "/usr/bin/sudo"),
    false,
  );
});
test("root, writable files or ancestors, symlink, absent/incorrect policy and disabled/unloaded profile block", () => {
  for (const overrides of [{ uid: 0 }, { platform: "darwin" }])
    assert.throws(
      () => verifyChromeStableHost(fixture(overrides).config),
      /unverified/,
    );
  for (const [path, change] of [
    [chrome, { uid: 1001 }],
    ["/opt", { mode: 0o775 }],
    [chrome, { isFile: () => false }],
    [profile, { mode: 0o666 }],
  ]) {
    const f = fixture();
    f.config.stat = (p) => ({
      ...f.defaults.stat(p),
      ...(p === path ? change : {}),
    });
    assert.throws(() => verifyChromeStableHost(f.config), /unverified/);
    assert.equal(
      f.commands.some(([file]) => file === chrome),
      false,
    );
  }
  for (const [path, value] of [
    [profile, policy.replace(chrome, "/tmp/chrome")],
    [profile, policy.replace("userns,", "deny userns,")],
    [profile, policy + "# changed"],
    ["/sys/module/apparmor/parameters/enabled", "N"],
    ["/proc/sys/kernel/apparmor_restrict_unprivileged_userns", "0"],
    [kernelProfiles, "other (unconfined)"],
    [kernelProfiles, "chrome (complain)"],
  ]) {
    const f = fixture();
    f.config.read = (p) => (p === path ? value : f.defaults.read(p));
    assert.throws(() => verifyChromeStableHost(f.config), /unverified/);
    assert.equal(
      f.commands.some(([file]) => file === chrome),
      false,
    );
  }
});
test("wrong package ownership, installation or binary version cannot pass", () => {
  for (const [match, response] of [
    [
      (file, args) => args[0] === "-S" && args[1] === chrome,
      "other: " + chrome,
    ],
    [
      (file, args) => args[0] === "-S" && args[1] === profile,
      "other: " + profile,
    ],
    [
      (file, args) => args[0] === "-W" && args[2] === "google-chrome-stable",
      "deinstalled\t158.0.8127.88-1",
    ],
    [(file) => file === chrome, "Google Chrome 1.2.3.4"],
  ]) {
    const f = fixture();
    f.config.execute = (file, args) =>
      match(file, args) ? response : f.defaults.execute(file, args);
    assert.throws(() => verifyChromeStableHost(f.config), /unverified/);
  }
});
test("unreadable loaded profiles may only use fixed readonly command on hosted CI", () => {
  for (const hosted of [true, false]) {
    const f = fixture({ hosted });
    f.config.read = (p) => {
      if (p === kernelProfiles) throw new Error("unreadable");
      return f.defaults.read(p);
    };
    if (hosted) {
      assert.equal(verifyChromeStableHost(f.config).profileLoaded, true);
      assert.ok(
        f.commands.some(
          ([file, args]) =>
            file === "/usr/bin/sudo" &&
            args.join(" ") === `-n /usr/bin/cat ${kernelProfiles}`,
        ),
      );
    } else {
      assert.throws(() => verifyChromeStableHost(f.config), /unverified/);
      assert.equal(
        f.commands.some(([file]) => file === "/usr/bin/sudo"),
        false,
      );
    }
  }
});
test("sandbox indicator is mandatory and separate context always closes; blocked navigation cannot pass", async () => {
  for (const mode of ["adequate", "inadequate", "missing", "external"]) {
    let closed = false,
      callback;
    const context = {
      async route(_pattern, handler) {
        callback = handler;
      },
      async newPage() {
        return {
          async goto(url) {
            assert.equal(url, "chrome://sandbox");
            if (mode === "external")
              await callback({
                request: () => ({ url: () => "https://example.invalid" }),
                abort: async () => {},
              });
          },
          getByText(value, options) {
            assert.equal(options.exact, true);
            return {
              async waitFor() {
                assert.equal(value, "You are adequately sandboxed.");
                if (mode === "missing") throw new Error("missing");
              },
              async isVisible() {
                assert.equal(value, "You are not adequately sandboxed!");
                return mode === "inadequate";
              },
            };
          },
        };
      },
      async close() {
        closed = true;
      },
    };
    const browser = {
      async newContext() {
        return context;
      },
    };
    if (mode === "adequate")
      assert.equal(await verifyActualSandbox(browser), true);
    else await assert.rejects(verifyActualSandbox(browser));
    assert.equal(closed, true);
  }
});

const sensitive = "qa-secret-placeholder /private/path ENV=secret";
const statFailure = (path) => (f) => {
  f.config.stat = (p) => {
    if (p === path) throw new Error(sensitive);
    return f.defaults.stat(p);
  };
};
const executeFailure = (match, response) => (f) => {
  f.config.execute = (file, args) => {
    if (match(file, args)) {
      if (response === undefined) throw new Error(sensitive);
      return response;
    }
    return f.defaults.execute(file, args);
  };
};
const readFailure = (path, response) => (f) => {
  f.config.read = (p) => {
    if (p === path) {
      if (response === undefined) throw new Error(sensitive);
      return response;
    }
    return f.defaults.read(p);
  };
};

for (const [stage, mutate] of [
  [
    "platform-uid",
    (f) => {
      f.config.uid = 0;
    },
  ],
  ["trusted-parent-metadata:opt:lstat", statFailure("/opt")],
  ["chrome-executable-metadata", statFailure(chrome)],
  ["apparmor-profile-metadata", statFailure(profile)],
  [
    "chrome-package-ownership",
    executeFailure(
      (_file, args) => args[0] === "-S" && args[1] === chrome,
      "other: " + chrome,
    ),
  ],
  [
    "chrome-package-version",
    executeFailure(
      (_file, args) => args[0] === "-W" && args[2] === "google-chrome-stable",
    ),
  ],
  [
    "apparmor-profile-ownership",
    executeFailure(
      (_file, args) => args[0] === "-S" && args[1] === profile,
      "other: " + profile,
    ),
  ],
  [
    "apparmor-profile-policy",
    readFailure(profile, policy.replace("userns,", "deny userns,")),
  ],
  [
    "apparmor-profile-checksum",
    executeFailure(
      (_file, args) => args[0] === "-W" && args[2] === "apparmor",
      profile + " " + "0".repeat(32),
    ),
  ],
  [
    "apparmor-enabled",
    readFailure("/sys/module/apparmor/parameters/enabled", "N"),
  ],
  [
    "apparmor-userns-restriction",
    readFailure("/proc/sys/kernel/apparmor_restrict_unprivileged_userns", "0"),
  ],
  [
    "apparmor-loaded-profile-read",
    (f) => {
      readFailure(kernelProfiles)(f);
      executeFailure((file) => file === "/usr/bin/sudo")(f);
    },
  ],
  [
    "apparmor-loaded-profile-mode",
    readFailure(kernelProfiles, "chrome (complain)"),
  ],
  [
    "chrome-binary-version",
    executeFailure((file) => file === chrome, "Google Chrome 1.2.3.4"),
  ],
]) {
  test("fixed preflight diagnostic rejects at " + stage, () => {
    const f = fixture();
    mutate(f);
    assert.throws(
      () => verifyChromeStableHost(f.config),
      (error) => {
        assert.equal(error.message, "chrome-stable-host-unverified");
        assert.equal(chromeStableHostDiagnostic(error), stage);
        assert.equal(
          chromeStableHostDiagnostic(new Error(error.message)),
          "unknown",
        );
        assert.equal(error.cause, undefined);
        assert.equal(JSON.stringify(error), "{}");
        assert.ok(!String(error).includes(sensitive));
        return true;
      },
    );
    if (stage !== "chrome-binary-version")
      assert.ok(!f.commands.some(([file]) => file === chrome));
  });
}

test("unbranded errors and forged diagnostic fields classify unknown without inspecting them", () => {
  for (const error of [
    undefined,
    null,
    sensitive,
    new Error(sensitive),
    { stage: "platform-uid", diagnostic: "chrome-binary-version" },
    new Proxy(
      {},
      {
        get: () => {
          throw new Error(sensitive);
        },
      },
    ),
  ])
    assert.equal(chromeStableHostDiagnostic(error), "unknown");
});

test("R4 conffile policy unchanged: verify declared MD5, keep prior behavior when no checksum is declared", () => {
  const f = fixture();
  executeFailure(
    (_file, args) => args[0] === "-W" && args[2] === "apparmor",
    "",
  )(f);
  assert.equal(verifyChromeStableHost(f.config).profileLoaded, true);
});

test("the runner exports only a fixed preflight stage code before browser launch; unknown remains blocked", async () => {
  const { readFileSync } = await import("node:fs");
  const runner = readFileSync(new URL("./run.mjs", import.meta.url), "utf8");
  assert.match(
    runner,
    /setupStage === "chrome-stable-preflight"\s*\? \{ diagnostic: chromeStableHostDiagnostic\(error\) \}/,
  );
  const preflight = runner.indexOf(
    "summary.chromeStable = verifyChromeStableHost()",
  );
  const launch = runner.indexOf("browser = await chromium.launch");
  assert.ok(preflight >= 0 && launch > preflight);
  assert.match(
    runner,
    /name: "setup",\s*status: "BLOCKED",\s*reason: setupStage/,
  );
  assert.match(runner, /if \(summary.status !== "PASS"\) process.exitCode = 1/);
});

test("default preflight subprocess failure cannot echo child stdout or stderr before sanitization", () => {
  // Isolate the built-in substitution in this child only. The gate uses its
  // real default execute callback and a real, harmless failing subprocess.
  // Never run or replace host dpkg, sudo, Chrome, or a security profile.
  const gateURL = new URL("./chrome-stable.mjs", import.meta.url).href;
  const script = `
    import childProcess from "node:child_process";
    import { syncBuiltinESMExports } from "node:module";
    import assert from "node:assert/strict";
    const original = childProcess.execFileSync;
    let actualExitSeven = false;
    childProcess.execFileSync = (file, args, options) => {
      assert.equal(file, "/usr/bin/dpkg-query");
      assert.deepEqual(args, ["-S", "/opt/google/chrome/chrome"]);
      try {
        return original(process.execPath, ["-e",
          "process.stdout.write('qa-fixture stdout /private/path ENV=fake');" +
          "process.stderr.write('qa-fixture stderr /private/path ENV=fake');" +
          "process.exit(7);"
        ], options);
      } catch (error) {
        actualExitSeven = error.status === 7 &&
          error.stdout === "qa-fixture stdout /private/path ENV=fake" &&
          error.stderr === "qa-fixture stderr /private/path ENV=fake";
        throw error;
      }
    };
    syncBuiltinESMExports();
    const { verifyChromeStableHost, chromeStableHostDiagnostic } =
      await import(${JSON.stringify(gateURL)});
    let report;
    try {
      verifyChromeStableHost({
        platform: "linux", uid: 1001, hosted: false,
        stat(path) {
          const file = ["/opt/google/chrome/chrome", "/etc/apparmor.d/chrome"].includes(path);
          return { uid: 0, mode: 0o755, isDirectory: () => !file, isFile: () => file };
        },
        read() { throw new Error("unexpected fixture read"); }
      });
      assert.fail("failing subprocess unexpectedly passed");
    } catch (error) {
      report = { message: error.message, diagnostic: chromeStableHostDiagnostic(error) };
      assert.equal(error.cause, undefined);
      assert.equal(JSON.stringify(error), "{}");
    }
    assert.ok(actualExitSeven, "fixture did not execute and fail as intended");
    process.stdout.write(JSON.stringify(report));
  `;
  const child = spawnSync(
    process.execPath,
    ["--input-type=module", "-e", script],
    {
      encoding: "utf8",
      timeout: 20000,
      maxBuffer: 1024 * 1024,
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  assert.equal(child.status, 0);
  assert.equal(child.signal, null);
  assert.equal(child.error, undefined);
  // Do not echo raw child output even when a regression occurs.
  assert.ok(child.stderr === "", "preflight leaked child stderr");
  assert.ok(
    child.stdout ===
      JSON.stringify({
        message: "chrome-stable-host-unverified",
        diagnostic: "chrome-package-ownership",
      }),
    "preflight emitted data other than its fixed stage and generic error",
  );
});

const parentLocations = [
  ["root", "/"],
  ["opt", "/opt"],
  ["google", "/opt/google"],
  ["chrome", "/opt/google/chrome"],
  ["etc", "/etc"],
  ["apparmor", "/etc/apparmor.d"],
];
for (const [location, path] of parentLocations) {
  for (const category of ["lstat", "type", "uid", "mode"]) {
    test(`parent diagnostic ${location}:${category} is fixed and fail closed`, () => {
      const f = fixture();
      f.config.stat = (p) => {
        const record = f.defaults.stat(p);
        if (p !== path) return record;
        if (category === "lstat") throw new Error(sensitive);
        if (category === "type") return { ...record, isDirectory: () => false };
        if (category === "uid") return { ...record, uid: 1001 };
        return { ...record, mode: 0o775 };
      };
      assert.throws(
        () => verifyChromeStableHost(f.config),
        (error) => {
          assert.equal(error.message, "chrome-stable-host-unverified");
          assert.equal(
            chromeStableHostDiagnostic(error),
            `trusted-parent-metadata:${location}:${category}`,
          );
          assert.equal(error.cause, undefined);
          assert.equal(JSON.stringify(error), "{}");
          assert.ok(!String(error).includes(sensitive));
          return true;
        },
      );
      assert.deepEqual(f.commands, []);
      assert.deepEqual(f.reads, []);
    });
  }
}
test("parent diagnostic rejects forged codes and reports first failing ancestor", () => {
  const f = fixture();
  f.config.stat = (p) => {
    if (p === "/opt" || p === "/etc") {
      const forged = new Error(sensitive);
      forged.diagnostic = "trusted-parent-metadata:root:uid";
      throw forged;
    }
    return f.defaults.stat(p);
  };
  assert.throws(
    () => verifyChromeStableHost(f.config),
    (error) => {
      assert.equal(
        chromeStableHostDiagnostic(error),
        "trusted-parent-metadata:opt:lstat",
      );
      assert.equal(error.cause, undefined);
      assert.ok(!String(error).includes(sensitive));
      return true;
    },
  );
  assert.equal(
    chromeStableHostDiagnostic({
      diagnostic: "trusted-parent-metadata:root:uid",
    }),
    "unknown",
  );
  assert.deepEqual(f.commands, []);
  assert.deepEqual(f.reads, []);
});
