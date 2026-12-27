import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  signerDigests,
  stageQaApks,
} from "../scripts/mobile-android-qa-sign.mjs";

const workflow = readFileSync(".github/workflows/mobile-ci.yml", "utf8");

test("trusted QA keystore is installed before the debug build without PR secret exposure", () => {
  const start = workflow.indexOf(
    "      - name: Install stable QA debug keystore",
  );
  const end = workflow.indexOf("      - name: Build debug APK");
  assert.ok(start > 0 && start < end);
  const step = workflow.slice(start, end);
  assert.match(step, /github\.ref == 'refs\/heads\/feat\/mobile-local'/);
  assert.match(step, /github\.event_name == 'push'/);
  assert.match(step, /github\.event_name == 'workflow_dispatch'/);
  assert.match(step, /secrets\.XRAPA_QA_ANDROID_DEBUG_KEYSTORE_B64/);
  assert.equal(
    workflow.match(/secrets\.XRAPA_QA_ANDROID_DEBUG_KEYSTORE_B64/g)?.length,
    1,
  );
  assert.match(step, /umask 077/);
  assert.match(step, /xrapa-qa-debug\.keystore/);
  assert.match(step, /base64 --decode/);
  assert.match(step, /keytool -list[\s\S]*-alias androiddebugkey/);
  assert.match(step, /require_stable_qa_key/);
  assert.doesNotMatch(step, /set -x/);
});

test("every Android candidate is verified before a stable or ephemeral QA artifact upload", () => {
  const verify = workflow.indexOf("      - name: Verify APK signatures");
  const upload = workflow.indexOf("      - uses: actions/upload-artifact@");
  assert.ok(
    verify > workflow.indexOf("      - name: Build debug APK") &&
      verify < upload,
  );
  const step = workflow.slice(verify, upload);
  assert.match(step, /node scripts\/mobile-android-qa-sign\.mjs/);
  assert.match(workflow, /keytool -exportcert/);
  assert.match(workflow, /sha256sum/);
  assert.match(step, /EXPECTED_QA_FINGERPRINT/);
  assert.match(
    workflow.slice(upload),
    /android-arm64-debug-apk-\$\{\{ steps\.qa-signature\.outputs\.mode \}\}/,
  );
});

test("mobile QA frontend, Android and iOS use the same Node 24 runtime as desktop QA", () => {
  const mobileVersions = [
    ...workflow.matchAll(
      /uses: actions\/setup-node@[^\n]+[\s\S]*?node-version:\s*(\d+)\s*$/gm,
    ),
  ].map((match) => match[1]);
  assert.deepEqual(mobileVersions, ["24", "24", "24"]);
  const desktop = readFileSync(".github/workflows/desktop-release.yml", "utf8");
  const desktopVersions = [
    ...desktop.matchAll(/node-version:\s*([^\n]+)/g),
  ].map((match) => match[1]);
  assert.ok(
    desktopVersions.length >= 3,
    "all desktop QA jobs must declare a Node runtime",
  );
  assert.ok(
    desktopVersions.every(
      (version) =>
        version.trim() === "24" || version.includes("inputs.qa_beta && '24'"),
    ),
  );
  assert.doesNotMatch(workflow, /cancel-in-progress:\s*true/);
});

test("stable signing stages all generated debug APKs using the persistent key; upload never takes raw outputs", () => {
  assert.match(workflow, /key="\$RUNNER_TEMP\/xrapa-qa-debug\.keystore"/);
  assert.match(workflow, /node scripts\/mobile-android-qa-sign\.mjs/);
  assert.match(
    workflow,
    /path: \$\{\{ runner\.temp \}\}\/xrapa-qa-apks\/\*\*\/\*\.apk/,
  );
  assert.doesNotMatch(
    workflow,
    /path: src-tauri\/gen\/android\/app\/build\/outputs\/apk\/\*\*\/\*\.apk/,
  );
});

const expected = "ab".repeat(32);
const other = "cd".repeat(32);
const cert = (digest: string) =>
  `Signer #1 certificate SHA-256 digest: ${digest}\n`;

test("APK digest parser accepts SDK-range and numbered certs, not source stamp or malformed digests", () => {
  assert.deepEqual(signerDigests(cert(expected.toUpperCase())), [expected]);
  assert.deepEqual(
    signerDigests(
      `Signer (minSdkVersion=33 (dev release=true), maxSdkVersion=37) certificate SHA-256 digest: ${expected}\r\nSource Stamp Signer certificate SHA-256 digest: ${other}\n`,
    ),
    [expected],
  );
  assert.throws(
    () =>
      signerDigests(
        "Source Stamp Signer certificate SHA-256 digest: " + expected,
      ),
    /missing/,
  );
  assert.throws(() => signerDigests(cert("a".repeat(63))), /Malformed/);
});

function signingFixture(
  fn: (options: {
    source: string;
    destination: string;
    key: string;
    apksigner: string;
  }) => void,
) {
  const root = mkdtempSync(join(tmpdir(), "xrapa-qa-sign-test-"));
  try {
    const source = join(root, "outputs");
    const destination = join(root, "staged");
    const key = join(root, "synthetic-not-a-real-key");
    mkdirSync(join(source, "universal/debug"), { recursive: true });
    mkdirSync(join(source, "arm64/debug"), { recursive: true });
    writeFileSync(
      join(source, "universal/debug/app-debug.apk"),
      "original-one",
    );
    writeFileSync(join(source, "arm64/debug/app-debug.apk"), "original-two");
    writeFileSync(key, "not a key");
    fn({ source, destination, key, apksigner: "mock" });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test("stable stage signs and verifies every APK with the exact key, irrespective of Gradle's signer", () => {
  signingFixture((options) => {
    let signs = 0,
      checked = 0;
    const mode = stageQaApks({
      ...options,
      fingerprint: expected,
      run(args) {
        if (args[0] === "sign") {
          assert.equal(args[args.indexOf("--ks") + 1], options.key);
          assert.equal(
            args[args.indexOf("--ks-key-alias") + 1],
            "androiddebugkey",
          );
          assert.equal(args[args.indexOf("--ks-type") + 1], "JKS");
          writeFileSync(args[args.indexOf("--out") + 1], "stable-content");
          signs++;
          return "";
        }
        assert.equal(args[0], "verify");
        if (args.at(-1)?.startsWith(options.destination)) {
          checked++;
          return `V3.0 Signer: (minSdkVersion=28, maxSdkVersion=2147483647) certificate SHA-256 digest: ${expected}`;
        }
        return `V3.0 Signer: certificate SHA-256 digest: ${other}`;
      },
    });
    assert.equal(mode, "stable-qa");
    assert.equal(signs, 2);
    assert.equal(checked, 2);
    assert.equal(
      readFileSync(
        join(options.source, "universal/debug/app-debug.apk"),
        "utf8",
      ),
      "original-one",
    );
  });
});

test("stable stage cannot pass if any staged signer differs, including multiple signers", () => {
  signingFixture((options) => {
    assert.throws(
      () =>
        stageQaApks({
          ...options,
          fingerprint: expected,
          run(args) {
            if (args[0] === "sign") {
              writeFileSync(args[args.indexOf("--out") + 1], "signed");
              return "";
            }
            return args.at(-1)?.startsWith(options.destination)
              ? cert(expected) +
                  `Signer #2 certificate SHA-256 digest: ${other}`
              : cert(other);
          },
        }),
      /does not match/,
    );
  });
});

test("ephemeral staging verifies all copies but never signs or needs a QA key", () => {
  signingFixture((options) => {
    let verified = 0;
    assert.equal(
      stageQaApks({
        ...options,
        key: join(options.source, "not-existing"),
        run(args) {
          assert.deepEqual(args.slice(0, 2), ["verify", "--print-certs"]);
          verified++;
          return cert(other);
        },
      }),
      "ephemeral-qa",
    );
    assert.equal(verified, 2);
    assert.equal(
      readFileSync(
        join(options.destination, "arm64/debug/app-debug.apk"),
        "utf8",
      ),
      "original-two",
    );
  });
});

test("non-debug artifacts fail closed before using a QA key", () => {
  signingFixture((options) => {
    mkdirSync(join(options.source, "release"), { recursive: true });
    writeFileSync(
      join(options.source, "release/app-release.apk"),
      "unexpected",
    );
    assert.throws(
      () =>
        stageQaApks({
          ...options,
          fingerprint: expected,
          run() {
            throw new Error("must not run");
          },
        }),
      /non-debug/,
    );
  });
});

test("Android SDK 37 prefixed signer labels verify every actual scheme certificate", () => {
  const output = [
    `V3.0 Signer: (minSdkVersion=28, maxSdkVersion=2147483647) certificate SHA-256 digest: ${expected}`,
    `V3.1 Signer: (minSdkVersion=33 (dev release=true), maxSdkVersion=2147483647) certificate SHA-256 digest: ${other}`,
    `V2 Signer: certificate SHA-256 digest: ${expected}`,
    `V1 Signer #2: certificate SHA-256 digest: ${other}`,
    `V3.2 Hybrid Classical Signer: (minSdkVersion=37, maxSdkVersion=2147483647) certificate SHA-256 digest: ${expected}`,
    `V3.2 Hybrid PQC Signer: (minSdkVersion=37, maxSdkVersion=2147483647) certificate SHA-256 digest: ${other}`,
    `Source Stamp Signer: certificate SHA-256 digest: ${other}`,
  ].join("\n");
  assert.deepEqual(signerDigests(output), [
    expected,
    other,
    expected,
    other,
    expected,
    other,
  ]);
  assert.throws(
    () =>
      signerDigests(
        cert(expected) +
          `Unexpected Signer: certificate SHA-256 digest: ${other}`,
      ),
    /Unknown/,
  );
  assert.throws(
    () =>
      signerDigests(
        `Source Stamp Signer: certificate SHA-256 digest: ${expected}`,
      ),
    /missing/,
  );
});

test("stable SDK37 verification detects mismatch across rotated or hybrid signers", () => {
  signingFixture((options) => {
    assert.throws(
      () =>
        stageQaApks({
          ...options,
          fingerprint: expected,
          run(args) {
            if (args[0] === "sign") {
              writeFileSync(args[args.indexOf("--out") + 1], "signed");
              return "";
            }
            return args.at(-1)?.startsWith(options.destination)
              ? `V3.0 Signer: (minSdkVersion=28, maxSdkVersion=36) certificate SHA-256 digest: ${expected}\nV3.1 Signer: (minSdkVersion=37, maxSdkVersion=2147483647) certificate SHA-256 digest: ${other}`
              : `V3.0 Signer: (minSdkVersion=28, maxSdkVersion=2147483647) certificate SHA-256 digest: ${other}`;
          },
        }),
      /does not match/,
    );
  });
});
