import assert from "node:assert/strict";
import test from "node:test";
import {
  filterRecordingHistory,
  type HistoryRange,
  type HistoryStatus,
} from "../src/lib/history-filter";
import type { NightJournal, Recording } from "../src/lib/recordings";

const now = Date.UTC(2026, 11, 18, 12);
const day = 86_400_000;
const sizes = [0, 1, 7, 30, 365, 1_000];
const statuses: HistoryStatus[] = ["all", "ready", "interrupted", "recording"];
const ranges: HistoryRange[] = ["all", 7, 30, 90];

type Fixture = {
  recordings: Recording[];
  journals: Record<string, NightJournal>;
};

function makeFixture(count: number): Fixture {
  const recordings = Array.from({ length: count }, (_, index) => ({
    id: `night-${index}`,
    // Pairs intentionally share a local date, representing multiple captures in one night.
    startedAt: now - Math.floor(index / 2) * day,
    duration: 7 * 3_600,
    size: 100_000 + index,
    mimeType: "audio/webm",
    status: (["ready", "interrupted", "recording"] as const)[index % 3],
    samples: [],
  })) satisfies Recording[];
  const journals = Object.fromEntries(
    recordings.map((recording, index) => [
      recording.id,
      {
        recordingId: recording.id,
        alcohol: false,
        caffeine: false,
        lateMeal: false,
        congestion: false,
        position: "unknown" as const,
        rested: 3,
        note:
          index % 10 === 0
            ? `заметка разбор ${index}`
            : `личная запись ${index}`,
        updatedAt: now,
      },
    ]),
  );
  return { recordings, journals };
}

function dateSearch(recording: Recording) {
  return new Intl.DateTimeFormat("ru-RU", {
    day: "numeric",
    month: "short",
  })
    .format(new Date(recording.startedAt))
    .toLocaleLowerCase("ru-RU");
}

function referenceFilter(
  recordings: Recording[],
  journals: Record<string, NightJournal>,
  options: {
    search: string;
    range: HistoryRange;
    status: HistoryStatus;
    now: number;
  },
) {
  const search = options.search.trim().toLocaleLowerCase("ru-RU");
  const cutoff =
    options.range === "all" ? -Infinity : options.now - options.range * day;
  return recordings.filter((recording) => {
    if (recording.startedAt < cutoff) return false;
    if (options.status !== "all" && recording.status !== options.status)
      return false;
    if (!search) return true;
    const date = new Intl.DateTimeFormat("ru-RU", {
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric",
    }).format(new Date(recording.startedAt));
    return `${date} ${dateSearch(recording)} ${journals[recording.id]?.note ?? ""}`
      .toLocaleLowerCase("ru-RU")
      .includes(search);
  });
}

test("history UX matrix covers 156 concrete size, range, status, search and combined-filter scenarios", () => {
  let scenarios = 0;
  for (const count of sizes) {
    const fixture = makeFixture(count);
    for (const status of statuses) {
      for (const range of ranges) {
        const options = { search: "", range, status, now };
        const actual = filterRecordingHistory(
          fixture.recordings,
          fixture.journals,
          options,
        );
        const expected = referenceFilter(
          fixture.recordings,
          fixture.journals,
          options,
        );
        assert.deepEqual(
          actual.map(({ id }) => id),
          expected.map(({ id }) => id),
          `status=${status}, range=${range}, recordings=${count}`,
        );
        scenarios += 1;
      }
    }
    const searchCases = [
      "разбор",
      fixture.recordings.length ? dateSearch(fixture.recordings[0]) : "18 дек.",
      "запроса-нет-123",
      "   ",
    ];
    for (const search of searchCases) {
      const options = {
        search,
        range: "all" as const,
        status: "all" as const,
        now,
      };
      const actual = filterRecordingHistory(
        fixture.recordings,
        fixture.journals,
        options,
      );
      const expected = referenceFilter(
        fixture.recordings,
        fixture.journals,
        options,
      );
      assert.deepEqual(
        actual.map(({ id }) => id),
        expected.map(({ id }) => id),
        `search=${JSON.stringify(search)}, recordings=${count}`,
      );
      scenarios += 1;
    }
    const combined = [
      { search: "разбор", range: 7 as const, status: "ready" as const },
      { search: "разбор", range: 30 as const, status: "interrupted" as const },
      { search: "разбор", range: 90 as const, status: "recording" as const },
      {
        search: fixture.recordings.length
          ? dateSearch(fixture.recordings.at(-1)!)
          : "18 дек.",
        range: "all" as const,
        status: "ready" as const,
      },
      { search: "запроса-нет-123", range: 30 as const, status: "all" as const },
      { search: "  ", range: "all" as const, status: "all" as const },
    ];
    for (const options of combined) {
      const actual = filterRecordingHistory(
        fixture.recordings,
        fixture.journals,
        { ...options, now },
      );
      const expected = referenceFilter(fixture.recordings, fixture.journals, {
        ...options,
        now,
      });
      assert.deepEqual(
        actual.map(({ id }) => id),
        expected.map(({ id }) => id),
        `combined=${JSON.stringify(options)}, recordings=${count}`,
      );
      scenarios += 1;
    }
    assert.equal(
      new Set(fixture.recordings.map(({ id }) => id)).size,
      count,
      `fixture cardinality ${count}`,
    );
  }
  assert.equal(scenarios, 156);
});

test("history filter preserves newest-first order for ties and keeps separate captures on the same day", () => {
  const { recordings, journals } = makeFixture(7);
  const result = filterRecordingHistory(recordings, journals, {
    search: "",
    range: "all",
    status: "all",
    now,
  });
  assert.equal(result.length, 7);
  assert.deepEqual(
    result
      .filter((recording) => recording.startedAt === now)
      .map(({ id }) => id),
    ["night-0", "night-1"],
  );
});
