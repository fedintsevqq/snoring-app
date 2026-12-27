import assert from "node:assert/strict";
import { test } from "node:test";
import {
  qaDesktopPlan,
  qaEnvironment,
  verifyAdhocSignature,
} from "../scripts/qa-desktop-build.mjs";

const csp =
  "default-src 'self'; script-src 'self' 'wasm-unsafe-eval' 'sha256-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA='; style-src 'self' 'unsafe-inline'";
const generated = {
  build: { beforeBuildCommand: "" },
  app: { security: { csp } },
};

for (const [platform, arch, target, bundles] of [
  ["darwin", "arm64", "aarch64-apple-darwin", ["app"]],
  ["darwin", "x64", "x86_64-apple-darwin", ["app"]],
  ["win32", "x64", "x86_64-pc-windows-msvc", ["nsis"]],
  ["linux", "x64", "x86_64-unknown-linux-gnu", ["deb", "appimage"]],
] as const)
  test(`${platform}/${arch} builds only intended local bundles`, () => {
    const plan = qaDesktopPlan(platform, arch, generated);
    assert.equal(plan.target, target);
    assert.equal(
      plan.config.productName,
      platform === "linux" ? "XrapaNet QA" : "ХрапаНет QA",
    );
    assert.equal(plan.config.mainBinaryName, "xrapa-net-qa");
    if (platform === "linux")
      assert.match(plan.config.productName, /^[A-Za-z0-9 ]+$/);
    assert.equal(plan.config.identifier, "net.xrapa.hrapanet.qa");
    assert.deepEqual(plan.bundles, bundles);
    assert.deepEqual(
      JSON.parse(plan.args[plan.args.indexOf("--config") + 1]),
      plan.config,
    );
    assert.deepEqual(
      plan.args
        .slice(plan.args.indexOf("--bundles") + 1)
        .filter((arg: string) => arg !== "--no-sign"),
      bundles,
    );
    assert.equal(plan.args[0], "build");
    assert.equal(plan.config.bundle.createUpdaterArtifacts, false);
    assert.equal(plan.config.app.security.csp, csp);
    assert.deepEqual(plan.config.build, {
      beforeBuildCommand: "",
      beforeBundleCommand: "",
    });
    assert.equal(plan.args.includes("--no-sign"), platform !== "darwin");
    if (platform === "darwin")
      assert.deepEqual(plan.config.bundle.macOS, { signingIdentity: "-" });
    else assert.equal(plan.config.bundle.macOS, undefined);
    if (platform === "win32")
      assert.deepEqual(plan.config.bundle.windows, {
        nsis: { installMode: "currentUser" },
      });
    else assert.equal(plan.config.bundle.windows, undefined);
  });
for (const [platform, arch] of [
  ["freebsd", "x64"],
  ["linux", "arm64"],
  ["win32", "arm64"],
  ["darwin", "ia32"],
])
  test(`unsupported ${platform}/${arch} fails closed`, () => {
    assert.throws(
      () => qaDesktopPlan(platform, arch, generated),
      /Unsupported/,
    );
  });
for (const [label, invalid] of [
  ["missing CSP", {}],
  [
    "nonempty hook",
    { ...generated, build: { beforeBuildCommand: "npm publish" } },
  ],
  [
    "missing hash",
    {
      ...generated,
      app: {
        security: {
          csp: "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'",
        },
      },
    },
  ],
  [
    "unsafe script inline",
    {
      ...generated,
      app: {
        security: {
          csp: csp.replace(
            "script-src 'self'",
            "script-src 'self' 'unsafe-inline'",
          ),
        },
      },
    },
  ],
] as const)
  test(`${label} fails without invoking a build`, () => {
    assert.throws(
      () => qaDesktopPlan("darwin", "arm64", invalid),
      /invalid generated CSP/,
    );
  });
test("generated overlay cannot inject arbitrary bundling or distribution options", () => {
  const plan = qaDesktopPlan("darwin", "arm64", {
    ...generated,
    build: { beforeBuildCommand: "", beforeBundleCommand: "untrusted" },
    bundle: {
      createUpdaterArtifacts: true,
      macOS: { signingIdentity: "Developer ID" },
    },
  });
  assert.equal(plan.config.build.beforeBundleCommand, "");
  assert.equal(plan.config.bundle.createUpdaterArtifacts, false);
  assert.equal(plan.config.bundle.macOS?.signingIdentity, "-");
});
test("environment retains ordinary toolchain and paths but removes release and notarization overrides", () => {
  const clean = qaEnvironment({
    PATH: "tools",
    HOME: "home",
    CARGO_TARGET_DIR: "a b",
    CARGO_BUILD_TARGET: "wrong",
    APPLE_SIGNING_IDENTITY: "secret",
    apple_api_key: "secret",
    TAURI_CONFIG: "override",
    TAURI_SIGNING_PRIVATE_KEY: "secret",
    GITHUB_TOKEN: "secret",
    GH_TOKEN: "secret",
    CSC_LINK: "secret",
    WINDOWS_SIGN_CERT: "secret",
    AZURE_ACCOUNT: "secret",
  });
  assert.deepEqual(clean, {
    PATH: "tools",
    HOME: "home",
    CARGO_TARGET_DIR: "a b",
  });
});
test("codesign report must explicitly be ad-hoc and not carry authority", () => {
  assert.doesNotThrow(() =>
    verifyAdhocSignature(
      "Executable=/path with spaces/ХрапаНет.app\nSignature=adhoc\nTeamIdentifier=not set\n",
    ),
  );
  assert.throws(
    () => verifyAdhocSignature("Authority=Developer ID Application\n"),
    /ad-hoc/,
  );
  assert.throws(
    () => verifyAdhocSignature("Signature=adhoc\nAuthority=Developer ID\n"),
    /ad-hoc/,
  );
  assert.throws(() => verifyAdhocSignature("Signature size=0\n"), /ad-hoc/);
});
