import { test } from "node:test";
import assert from "node:assert/strict";
import * as evidence from "./evidence.mjs";
import {
  expectedTimes,
  pdfTextChecks,
  pdfGeometryChecks,
  restorationVerdict,
} from "./evidence.mjs";

test("same document plus both genuine persisted events are required for PASS", () => {
  const good = {
    sameDocument: true,
    pagehidePersisted: true,
    pageshowPersisted: true,
    beforeClean: true,
    afterClean: true,
  };
  assert.equal(restorationVerdict(good), "PASS");
  for (const key of ["sameDocument", "pagehidePersisted", "pageshowPersisted"])
    assert.equal(restorationVerdict({ ...good, [key]: false }), "BLOCKED");
  for (const key of ["beforeClean", "afterClean"])
    assert.equal(restorationVerdict({ ...good, [key]: false }), "FAIL");
});
test("missing offsets, disclaimers or private markers fail text gate", () => {
  const all = [
    ...expectedTimes,
    ...expectedTimes.slice(0, 2),
    "1753–1813",
    "America/New_York",
    "Часовой пояс источника не определяется",
    "не диагностикой апноэ",
    "Отсутствие отметок не исключает нарушений",
    "не являются медицинскими вероятностями",
  ].join("\n");
  assert.ok(Object.values(pdfTextChecks(all)).every(Boolean));
  for (const value of expectedTimes)
    assert.equal(pdfTextChecks(all.replace(value, "")).distinctOffsets, false);
  assert.equal(
    pdfTextChecks(all.replace("не диагностикой апноэ", "")).medicalDisclaimer,
    false,
  );
  assert.equal(
    pdfTextChecks(all + " qa-synthetic-private-report-id").privacy,
    false,
  );
  assert.equal(
    pdfTextChecks(all + " QA_SYNTHETIC_PRIVATE_NOTE_MUST_NOT_PRINT").privacy,
    false,
  );
  assert.equal(
    pdfTextChecks(all + " QA_SYNTHETIC_PRIVATE_\nNOTE_MUST_NOT_PRINT").privacy,
    false,
  );
});
test("physical word boxes must be finite and inside every page", () => {
  const xml =
    '<page width="595.00" height="842.00"><word xMin="12.0" yMin="14.0" xMax="44.0" yMax="22.0">qa</word></page>';
  assert.deepEqual(pdfGeometryChecks(xml), {
    pages: 1,
    words: 1,
    bounded: true,
  });
  assert.equal(
    pdfGeometryChecks(xml + '<page width="595.0" height="842.0"></page>')
      .bounded,
    false,
  );
  assert.equal(
    pdfGeometryChecks(xml.replace('xMax="44.0"', 'xMax="596.0"')).bounded,
    false,
  );
  assert.equal(
    pdfGeometryChecks(xml.replace('xMin="12.0"', 'xMin="-1.0"')).bounded,
    false,
  );
  assert.equal(
    pdfGeometryChecks(xml.replace('xMax="44.0"', 'xMax="NaN"')).bounded,
    false,
  );
  assert.equal(
    pdfGeometryChecks(xml + '<page height="1" width="1">bad</page>').bounded,
    false,
  );
  assert.equal(pdfGeometryChecks("").bounded, false);
});

test("launch diagnostics emit only fixed categories, never raw browser errors", () => {
  const cases = [
    [
      new Error(
        "Target page, context or browser has been closed\nNo usable sandbox! /private-fixture-token",
      ),
      "sandbox-unavailable",
    ],
    [
      new Error("Failed to move to new namespace: Operation not permitted"),
      "sandbox-unavailable",
    ],
    [
      new Error("Executable doesn't exist at /private-fixture-token"),
      "browser-executable-unavailable",
    ],
    [
      new Error(
        "chrome: error while loading shared libraries: libX.so: cannot open shared object file",
      ),
      "browser-dependencies-unavailable",
    ],
    [new Error("Timeout 30000ms exceeded"), "browser-launch-timeout"],
    [
      new Error("Target page, context or browser has been closed"),
      "browser-process-exited",
    ],
    [new Error("unrecognized /private-fixture-token"), "unknown-launch-error"],
    [null, "unknown-launch-error"],
    [{ message: 123 }, "unknown-launch-error"],
  ];
  for (const [error, expected] of cases) {
    const result = evidence.chromiumLaunchDiagnostic(error);
    assert.equal(result, expected);
    assert.doesNotMatch(result, /private-fixture-token|\/|\s/);
  }
});
