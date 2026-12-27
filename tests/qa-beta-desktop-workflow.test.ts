import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const workflow = readFileSync(".github/workflows/desktop-release.yml", "utf8");
const productionConfig = JSON.parse(
  readFileSync("src-tauri/tauri.conf.json", "utf8"),
);
const schema = JSON.parse(
  readFileSync("node_modules/@tauri-apps/cli/config.schema.json", "utf8"),
);

function job(name: string) {
  const block = workflow.match(
    new RegExp(`^  ${name}:\\n([\\s\\S]*?)(?=^  [a-z]+:|$(?![\\s\\S]))`, "m"),
  )?.[1];
  assert.ok(block, `missing job ${name}`);
  return block;
}

function qaConfig(name: string) {
  const block = job(name);
  const literal = block.match(/['"](\{"productName":.*?\})['"]/)?.[1];
  assert.ok(literal, `missing literal QA override for ${name}`);
  return JSON.parse(literal);
}

test("QA beta is opt-in and rejects private model selections before checkout", () => {
  assert.match(
    workflow,
    /^      qa_beta:\n        description: .*\n        type: boolean\n        default: false$/m,
  );
  const quality = job("quality");
  assert.match(
    quality,
    /if: inputs.qa_beta && \(inputs.include_ast \|\| inputs.include_rhythm\)/,
  );
  assert.ok(
    quality.indexOf("if: inputs.qa_beta") < quality.indexOf("actions/checkout"),
  );
  assert.match(quality, /QA beta uses the public-safe YAMNet fallback/);
  assert.match(
    job("model"),
    /if: "!inputs.qa_beta && \(inputs.include_ast \|\| inputs.include_rhythm\)"/,
  );
  assert.match(job("frontend"), /--verify-packaged/);
});

for (const name of ["macos", "windows", "linux"]) {
  test(`QA ${name} has isolated app ID, binary name, no updater, and schema-supported config`, () => {
    const config = qaConfig(name);
    assert.equal(config.identifier, "net.xrapa.hrapanet.qa");
    assert.equal(config.mainBinaryName, "xrapa-net-qa");
    assert.equal(
      config.productName,
      name === "linux" ? "XrapaNet QA" : "ХрапаНет QA",
    );
    assert.notEqual(config.identifier, productionConfig.identifier);
    assert.notEqual(config.productName, productionConfig.productName);
    assert.equal(config.bundle.createUpdaterArtifacts, false);
    assert.ok(schema.properties.mainBinaryName);
    assert.ok(
      schema.definitions.BundleConfig.properties.createUpdaterArtifacts,
    );
    assert.deepEqual(Object.keys(config).sort(), [
      "bundle",
      "identifier",
      "mainBinaryName",
      "productName",
    ]);
    assert.equal(config.bundle.windows?.signCommand, undefined);
  });
}

test("macOS QA uses explicit ad-hoc signing and verifies app before uploading DMG", () => {
  const mac = job("macos");
  assert.equal(qaConfig("macos").bundle.macOS.signingIdentity, "-");
  assert.match(mac, /if: inputs.qa_beta/);
  assert.match(mac, /codesign --verify --deep --strict/);
  assert.match(mac, /Signature=adhoc/);
  assert.match(mac, /CFBundleIdentifier/);
  assert.ok(
    mac.indexOf("codesign --verify") < mac.indexOf("Upload installers"),
  );
  assert.match(mac, /--bundles dmg/);
  assert.match(mac, /if: "!inputs.qa_beta"/);
});

test("Windows QA is per-user NSIS only, unsigned, without MSI", () => {
  const windows = job("windows");
  assert.equal(
    qaConfig("windows").bundle.windows.nsis.installMode,
    "currentUser",
  );
  assert.match(windows, /--no-sign/);
  assert.match(windows, /--bundles nsis/);
  assert.match(
    windows,
    /Build MSI installer \(best effort\)\n        if: "!inputs.qa_beta"/,
  );
  assert.match(windows, /QA beta must not upload MSI/);
});

test("Linux QA uses distinct binary and ASCII Debian package name", () => {
  const linux = job("linux");
  assert.equal(qaConfig("linux").productName, "XrapaNet QA");
  assert.match(linux, /dpkg-deb -f .* Package/);
  assert.match(linux, /xrapa-net-qa/);
  assert.match(linux, /--bundles appimage,deb/);
});

test("QA asset and artifact names cannot be mistaken for production", () => {
  for (const name of ["macos", "windows", "linux"]) {
    const block = job(name);
    assert.match(block, /inputs.qa_beta && 'xrapa-qa' \|\| 'xrapa-release'/);
    assert.match(block, /inputs.qa_beta && 'xrapa-qa-' \|\| ''/);
    assert.match(block, /(?:shasum -a 256|sha256sum)/);
    assert.ok(
      block.indexOf("Prepare release assets and checksums") <
        block.indexOf("Upload installers"),
    );
  }
  assert.match(
    job("frontend"),
    /inputs.qa_beta && 'xrapa-qa-static-frontend' \|\| 'release-static-frontend'/,
  );
  assert.match(workflow, /permissions:\n  contents: read/);
  assert.doesNotMatch(workflow, /gh release (?:create|upload|edit)/);
});

test("QA beta aligns Node 24 across all desktop jobs, without changing production Node 22", () => {
  for (const name of [
    "quality",
    "model",
    "frontend",
    "macos",
    "windows",
    "linux",
  ]) {
    assert.match(
      job(name),
      /node-version: \$\{\{ inputs.qa_beta && '24' \|\| '22' \}\}/,
    );
  }
});

test("macOS QA retains app bundle for integrity checks after DMG packaging, but uploads DMG only", () => {
  const mac = job("macos");
  const qaBuild = mac.slice(
    mac.indexOf("Build local-ad-hoc QA macOS DMG"),
    mac.indexOf("Verify ad-hoc QA app identity"),
  );
  const productionBuild = mac.slice(
    mac.indexOf("Build unsigned macOS DMG"),
    mac.indexOf("Build local-ad-hoc QA macOS DMG"),
  );
  assert.match(qaBuild, /--bundles app,dmg\s*$/m);
  assert.match(productionBuild, /--bundles dmg\s*$/m);
  const verify = mac.slice(
    mac.indexOf("Verify ad-hoc QA app identity"),
    mac.indexOf("Prepare release assets and checksums"),
  );
  assert.match(verify, /test -d "\$app"/);
  assert.match(verify, /CFBundleIdentifier.*net\.xrapa\.hrapanet\.qa/);
  assert.match(verify, /codesign --verify --deep --strict/);
  assert.match(verify, /Signature=adhoc/);
  assert.match(verify, /codesign -d --entitlements :-/);
  assert.match(verify, /com\.apple\.security\.device\.audio-input/);
  assert.match(verify, /NSMicrophoneUsageDescription/);
  const assets = mac.slice(
    mac.indexOf("Prepare release assets and checksums"),
    mac.indexOf("Upload installers"),
  );
  assert.match(assets, /bundle\/dmg -type f -name '\*\.dmg'/);
  assert.doesNotMatch(assets, /\.app\b|bundle\/macos/);
});
