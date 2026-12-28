// Isolated browser QA entry; never part of a production route or app build.
import React from "react";
import { createRoot } from "react-dom/client";
import { PrivateBetaContributionPanel } from "../../src/components/PrivateBetaContributionPanel";
import { PrintNightReportButton } from "../../src/app/night-print-report";
import { makeNightWavHeader } from "../../src/lib/mobile-night-recorder";
import type { Recording } from "../../src/lib/recordings";
import type { HealthDeviceSummary } from "../../src/lib/health-device-sync";
import "../../src/app/globals.css";

const from = Date.parse("2026-11-01T05:30:17Z");
const to = Date.parse("2026-11-01T06:30:17Z");
const reportNight: Recording = {
  id: "qa-synthetic-private-report-id",
  note: "QA_SYNTHETIC_PRIVATE_NOTE_MUST_NOT_PRINT",
  startedAt: from,
  endedAt: to,
  duration: 3600,
  size: 0,
  mimeType: "audio/webm",
  status: "ready",
  samples: [],
  rhythmModelAvailable: true,
  respiratoryAcousticEvents: [
    {
      id: "synthetic-rhythm-dst",
      kind: "rhythm-cycle",
      startSecond: 1753,
      endSecond: 1813,
      score: 0.8,
      model: "synthetic-rhythm-fixture",
    },
  ],
};
const summary: HealthDeviceSummary = {
  source: "apple-health",
  window: { startMs: from, endMs: to, approximate: false },
  importedAt: to + 1000,
  state: "partial",
  truncated: true,
  observationCount: 6,
  counts: { heartRate: 2, spo2: 1, sleepStage: 2, breathingDisturbances: 1 },
  missingKinds: ["respiratoryRate"],
  failedKinds: ["respiratoryRate"],
  originCounts: { watch: 4, other: 1, unknown: 1 },
  firstMs: from,
  lastMs: to - 1000,
  numeric: {
    heartRate: { count: 2, min: 60, max: 72, mean: 66 },
    spo2: { count: 1, min: 97, max: 97, mean: 97 },
    breathingDisturbances: { count: 1, min: 2.5, max: 2.5, mean: 2.5 },
  },
};
const familyNight = {
  id: "native-night-qa-synthetic",
  status: "ready" as const,
  mimeType: "audio/wav",
  size: 44 + 32000 * 20,
  duration: 20,
};
const root = document.getElementById("fixture");
if (!root) throw new Error("fixture-root-missing");
if (window.location.pathname === "/family") {
  createRoot(root).render(
    <PrivateBetaContributionPanel
      night={familyNight}
      readClip={async (_night, start, duration, signal) => {
        if (signal?.aborted || start !== 0 || duration !== 1)
          throw new Error("synthetic-clip-invalid");
        // Real replay of one second of synthetic silence, never microphone.
        return new Blob([makeNightWavHeader(32000), new Uint8Array(32000)], {
          type: "audio/wav",
        });
      }}
      saveContribution={async () => {
        // Real component still encrypts synthetic data in memory. Discard its
        // blob; do not download/write or send it. Record only a count.
        root.dataset.syntheticSaves = String(
          Number(root.dataset.syntheticSaves ?? "0") + 1,
        );
        return "saved";
      }}
    />,
  );
} else if (window.location.pathname === "/report") {
  createRoot(root).render(
    <PrintNightReportButton night={reportNight} healthSummaries={[summary]} />,
  );
} else throw new Error("fixture-route-invalid");
