import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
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
