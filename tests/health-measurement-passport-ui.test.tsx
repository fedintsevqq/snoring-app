import assert from "node:assert/strict";
import { test } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { normalizeObservation } from "../src/lib/health-measurement-provenance";
import { HealthMeasurementPassportPanel } from "../src/components/HealthMeasurementPassportPanel";
const base = {
  source: "ble",
  origin: "watch",
  deviceKey: "private-id",
  metric: "rmssd",
  unit: "ms",
  value: 35,
  method: "ecg-rr",
  sourceRecordId: "private-record",
  startMs: 1760000000000,
  endMs: 1760000300000,
  durationMs: 300000,
  position: "seated",
  protocol: "resting",
  quality: "good",
  artifactFraction: 0.01,
};
test("measurement passports distinguish PRV and ECG HRV, hide IDs and show provenance", () => {
  const a = normalizeObservation(base)!,
    b = normalizeObservation({ ...base, method: "ppg-prv" })!;
  const html = renderToStaticMarkup(
    <HealthMeasurementPassportPanel observations={[a, b]} />,
  );
  assert.match(html, /HRV по ЭКГ/);
  assert.match(html, /PRV по PPG/);
  assert.match(html, /Bluetooth/);
  assert.match(html, /1%/);
  assert.doesNotMatch(html, /private-id|private-record/);
});
test("empty and legacy sources do not claim normality or fabricate method", () => {
  assert.match(
    renderToStaticMarkup(<HealthMeasurementPassportPanel observations={[]} />),
    /Нет измерений/,
  );
  const v = normalizeObservation({
    source: "apple-health",
    metric: "heartRate",
    unit: "bpm",
    value: 60,
    startMs: base.startMs,
    endMs: base.startMs,
  })!;
  const html = renderToStaticMarkup(
    <HealthMeasurementPassportPanel observations={[v]} />,
  );
  assert.match(html, /Apple Health/);
  assert.match(html, /Метод не указан/);
  assert.match(html, /Качество не указано/);
  assert.doesNotMatch(html, /Норма/);
});
