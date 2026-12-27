import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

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
  assert.match(step, /debug\.keystore/);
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
  assert.match(step, /apksigner.*verify.*--print-certs/);
  assert.match(workflow, /keytool -exportcert/);
  assert.match(workflow, /sha256sum/);
  assert.match(step, /find .* -name "\*\.apk"/);
  assert.match(step, /stable-qa/);
  assert.match(step, /ephemeral-qa/);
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
