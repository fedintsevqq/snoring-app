import assert from "node:assert/strict";
import { test } from "node:test";
import {
  isMissedAlarmOccurrence,
  MAX_CUSTOM_ALARM_DURATION_SECONDS,
  MAX_LATE_ALARM_GRACE_MS,
  probeCustomAlarmDuration,
  validateCustomAlarmDuration,
} from "../src/lib/alarm-audio";

test("custom alarm audio accepts supported lengths and rejects excessive decoded duration", () => {
  assert.doesNotThrow(() => validateCustomAlarmDuration(1));
  assert.doesNotThrow(() =>
    validateCustomAlarmDuration(MAX_CUSTOM_ALARM_DURATION_SECONDS),
  );
  assert.throws(
    () => validateCustomAlarmDuration(MAX_CUSTOM_ALARM_DURATION_SECONDS + 0.01),
    /длиннее 10 минут/,
  );
  assert.throws(
    () => validateCustomAlarmDuration(Number.NaN),
    /длительность аудиофайла/,
  );
});

test("metadata duration probe releases its temporary Blob URL", async () => {
  let revoked = "";
  const audio: {
    canPlayType: () => string;
    preload: string;
    duration: number;
    onloadedmetadata: (() => void) | null;
    onerror: (() => void) | null;
    src: string;
    load: () => void;
    pause: () => void;
    removeAttribute: () => void;
    onload: () => void;
  } = {
    canPlayType: () => "probably",
    preload: "",
    duration: 90,
    onloadedmetadata: null,
    onerror: null,
    src: "",
    load: () => {
      if (audio.src) queueMicrotask(audio.onload);
    },
    pause: () => undefined,
    removeAttribute: () => {
      audio.src = "";
    },
    onload: () => audio.onloadedmetadata?.(),
  };
  const duration = await probeCustomAlarmDuration(
    new Blob(["synthetic compressed audio"], { type: "audio/mpeg" }),
    () => audio as unknown as HTMLAudioElement,
    () => "blob:synthetic-audio",
    (url) => {
      revoked = url;
    },
  );
  assert.equal(duration, 90);
  assert.equal(revoked, "blob:synthetic-audio");
  assert.equal(audio.src, "");
});

test("missed alarms are skipped only after the one-hour grace window", () => {
  assert.equal(isMissedAlarmOccurrence(3_600_000, 0), false);
  assert.equal(isMissedAlarmOccurrence(MAX_LATE_ALARM_GRACE_MS + 1, 0), true);
  assert.equal(isMissedAlarmOccurrence(Number.NaN, 0), false);
});
