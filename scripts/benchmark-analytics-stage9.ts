import { performance } from "node:perf_hooks";
import type { Recording } from "../src/lib/recordings";
import {
  ANALYTICS_METRICS,
  filterAnalyticsPeriod,
  getNightMetric,
  makeCalendarMonth,
  makeHourlyHeatmap,
} from "../src/lib/analytics-stage9";

const now = Date.now();
const makeRow = (index: number): Recording => ({
  id: `synthetic-${index}`,
  startedAt: now - index * 86_400_000,
  duration: 8 * 3_600,
  size: 0,
  mimeType: "audio/webm",
  status: "ready",
  samples: [],
  snoreAnalysisStatus: "ready",
  snoreAnalysisCoverage: 0.98,
  snoreEventCount: index % 16,
  snoreEpisodeCount: index % 11,
  snoreEventDurationSeconds: (index % 11) * 15,
  snoreEventLongestSeconds: index % 11 ? 24 : 0,
  snoreTimelineBuckets: [
    {
      localDate: new Date(now - index * 86_400_000).toISOString().slice(0, 10),
      hour: index % 24,
      eventSeconds: index % 30,
      analyzedSeconds: 1_200,
    },
  ],
});

for (const count of [0, 1, 7, 30, 365, 1095, 3000]) {
  const rows = Array.from({ length: count }, (_, index) => makeRow(index));
  const start = performance.now();
  const recent = filterAnalyticsPeriod(rows, { kind: "days", value: 90 }, now);
  const calendar = makeCalendarMonth(
    new Date(now).getFullYear(),
    new Date(now).getMonth(),
    rows,
  );
  const metrics = rows.flatMap((row) =>
    ANALYTICS_METRICS.map((metric) => getNightMetric(row, metric.id)),
  );
  const heat = makeHourlyHeatmap(recent);
  const elapsedMs = performance.now() - start;
  if (
    metrics.length !== count * ANALYTICS_METRICS.length ||
    calendar.length < 28 ||
    heat.length !== 24
  )
    throw new Error("Benchmark invariant failed");
  console.log(`${count}\t${elapsedMs.toFixed(3)} ms`);
}
