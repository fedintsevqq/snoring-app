import "fake-indexeddb/auto";
import test, { afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { indexedDB } from "fake-indexeddb";
import { getSettings, saveSettings } from "../src/lib/recordings";
import {
  evaluateAutoStop,
  localDayKey,
  nextAlarmStopTarget,
  nextLocalClockTarget,
  nextReminderOccurrence,
  resolveNextAutoStopTarget,
} from "../src/lib/auto-stop";

const DB = "hrapnet-local";
const clearDb = () =>
  new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase(DB);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
    request.onblocked = () =>
      reject(new Error("settings fixture DB is still open"));
  });
const openDb = () =>
  new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB, 2);
    request.onupgradeneeded = () => {
      const db = request.result;
      db.createObjectStore("recordings", { keyPath: "id" });
      const parts = db.createObjectStore("parts", { keyPath: "key" });
      parts.createIndex("by-recording", "recordingId", { unique: false });
      db.createObjectStore("journal", { keyPath: "recordingId" });
      db.createObjectStore("settings", { keyPath: "key" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
beforeEach(clearDb);
afterEach(clearDb);

test("night automation settings default safely and normalize imported values", async () => {
  const defaults = await getSettings();
  assert.equal(defaults.nightAutomation.autoStopMode, "manual");
  assert.equal(defaults.nightAutomation.reminderEnabled, false);
  const saved = await saveSettings({
    nightAutomation: {
      nightModeEnabled: true,
      lockControls: true,
      hideSecondary: true,
      autoStopMode: "time",
      autoStopHours: 99,
      autoStopAt: "26:70",
      reminderEnabled: true,
      reminderTime: "21:45",
      reminderDays: [1, 1, 8, -1, 0],
      skippedReminderDate: "2026-03-04",
    },
  });
  assert.equal(saved.nightAutomation.autoStopMode, "time");
  assert.equal(saved.nightAutomation.autoStopHours, 48);
  assert.equal(saved.nightAutomation.autoStopAt, "07:30");
  assert.deepEqual(saved.nightAutomation.reminderDays, [1, 0]);
  assert.equal(saved.nightAutomation.skippedReminderDate, "2026-03-04");
  const db = await openDb();
  const stored = await new Promise<unknown>((resolve, reject) => {
    const request = db
      .transaction("settings")
      .objectStore("settings")
      .get("app");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  db.close();
  assert.ok(stored);
});

test("skipped reminder dates must be real local calendar dates", async () => {
  const defaults = await getSettings();
  const leapDay = await saveSettings({
    nightAutomation: {
      ...defaults.nightAutomation,
      skippedReminderDate: "2024-02-29",
    },
  });
  assert.equal(leapDay.nightAutomation.skippedReminderDate, "2024-02-29");
  const impossibleDay = await saveSettings({
    nightAutomation: {
      ...leapDay.nightAutomation,
      skippedReminderDate: "2026-02-31",
    },
  });
  assert.equal(impossibleDay.nightAutomation.skippedReminderDate, undefined);
});

test("duration auto-stop counts active time and local-clock stop is wall-clock based", () => {
  assert.equal(
    evaluateAutoStop({
      mode: "duration",
      elapsedSeconds: 3_599,
      durationHours: 1,
      now: 0,
      targetTimestamp: null,
    }),
    null,
  );
  assert.equal(
    evaluateAutoStop({
      mode: "duration",
      elapsedSeconds: 3_600,
      durationHours: 1,
      now: 0,
      targetTimestamp: null,
    }),
    "duration",
  );
  assert.equal(
    evaluateAutoStop({
      mode: "duration",
      elapsedSeconds: 4_000,
      durationHours: 0,
      now: 0,
      targetTimestamp: null,
    }),
    "duration",
  );
  assert.equal(
    evaluateAutoStop({
      mode: "time",
      elapsedSeconds: 0,
      durationHours: 1,
      now: 20,
      targetTimestamp: 20,
    }),
    "time",
  );
  assert.equal(
    evaluateAutoStop({
      mode: "alarm",
      elapsedSeconds: 0,
      durationHours: 1,
      now: 99_999,
      targetTimestamp: 99_999,
    }),
    "time",
  );
  assert.equal(
    evaluateAutoStop({
      mode: "alarm",
      elapsedSeconds: 0,
      durationHours: 1,
      now: 99_999,
      targetTimestamp: null,
    }),
    null,
  );
});

test("local clock targets roll to tomorrow and reject invalid clock inputs", () => {
  const now = new Date(2026, 5, 12, 23, 0, 0).getTime();
  const target = nextLocalClockTarget(now, "07:30");
  assert.ok(target !== null);
  assert.equal(new Date(target!).getDate(), 13);
  assert.equal(new Date(target!).getHours(), 7);
  assert.equal(nextLocalClockTarget(now, "24:00"), null);
  assert.equal(nextLocalClockTarget(Number.NaN, "07:30"), null);
});

test("weekday reminder schedule skips disabled weekdays and a user-skipped date", () => {
  const now = new Date(2026, 5, 12, 18, 0, 0).getTime();
  const target = nextReminderOccurrence(now, "20:30", [6, 0], "2026-06-13");
  assert.ok(target !== null);
  assert.equal(new Date(target!).getDay(), 0);
  assert.equal(new Date(target!).getHours(), 20);
  assert.equal(localDayKey(target!), "2026-06-14");
  assert.equal(nextReminderOccurrence(now, "20:30", [], undefined), null);
  assert.equal(nextReminderOccurrence(now, "99:99", [5], undefined), null);
});

test("alarm auto-stop chooses the nearest enabled repeat and ignores disabled or invalid schedules", () => {
  const now = new Date(2026, 5, 12, 18, 0, 0).getTime();
  const target = nextAlarmStopTarget(now, [
    { enabled: false, time: "19:00", repeatDays: [5] },
    { enabled: true, time: "07:00", repeatDays: [6] },
    { enabled: true, time: "07:30", repeatDays: [1] },
    { enabled: true, time: "bad", repeatDays: [5] },
  ]);
  assert.ok(target !== null);
  assert.equal(new Date(target!).getDay(), 6);
  assert.equal(new Date(target!).getHours(), 7);
  assert.equal(nextAlarmStopTarget(now, []), null);
  assert.equal(
    nextAlarmStopTarget(now, [
      { enabled: true, time: "20:00", repeatDays: [] },
    ]),
    null,
  );
});

test("live auto-stop target resolver respects manual defaults and alarm stop consent", () => {
  const now = new Date(2026, 5, 12, 18, 0, 0).getTime();
  assert.equal(
    resolveNextAutoStopTarget({ mode: "manual", now, clock: "20:00" }),
    null,
  );
  const target = resolveNextAutoStopTarget({
    mode: "alarm",
    now,
    clock: "20:00",
    primaryAlarm: {
      enabled: true,
      stopRecordingAtAlarm: false,
      time: "19:00",
      repeatDays: [5],
    },
    extraAlarms: [{ enabled: true, time: "07:00", repeatDays: [6] }],
  });
  assert.ok(target !== null);
  assert.equal(new Date(target!).getDay(), 6);
  assert.equal(new Date(target!).getHours(), 7);
});
