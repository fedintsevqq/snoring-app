import assert from "node:assert/strict";
import test from "node:test";
import { summarizeAlarmForMcp } from "@/lib/mcp-status";
import type { AlarmSettings } from "@/lib/recordings";

test("MCP app-status alarm summary omits custom audio payload and private schedule details", () => {
  const alarm: AlarmSettings = {
    enabled: true,
    time: "06:30",
    bedtime: "22:30",
    repeatDays: [1, 2, 3, 4, 5],
    wakeWindowMinutes: 20,
    volume: 0.7,
    sound: "custom",
    fadeSeconds: 30,
    stopRecordingAtAlarm: true,
    customAudioData: `data:audio/wav;base64,${"a".repeat(2 * 1024 * 1024)}`,
    customAudioName: "private-alarm-sound.wav",
    extraSchedules: [
      {
        id: "schedule-private-id",
        label: "Private schedule label",
        enabled: true,
        time: "07:15",
        bedtime: "23:00",
        repeatDays: [0, 6],
        wakeWindowMinutes: 10,
      },
    ],
  };

  const summary = summarizeAlarmForMcp(alarm);
  const response = JSON.stringify(summary);
  assert.deepEqual(summary, {
    enabled: true,
    activeScheduleCount: 2,
    sound: "custom",
    hasCustomSound: true,
  });
  assert.ok(response.length < 512);
  assert.doesNotMatch(
    response,
    /private-alarm-sound|schedule-private-id|audio\/wav/,
  );
});

import { settingsForMcp, startForMcp, stopForMcp } from "@/lib/mcp-status";
import { DEFAULT_SETTINGS } from "@/lib/recordings";
import { writeMirrorChunks } from "@/lib/desktop-platform";

test("MCP settings omit large audio without changing stored settings", () => {
  const customAudioData = "a".repeat(2000000);
  const settings = {
    ...DEFAULT_SETTINGS,
    alarm: { ...DEFAULT_SETTINGS.alarm, customAudioData },
  };
  const result = settingsForMcp(settings);
  assert.equal("customAudioData" in result.alarm, false);
  assert.equal(settings.alarm.customAudioData, customAudioData);
  assert.ok(JSON.stringify(result).length < 5000);
});
test("MCP rejects refused starts and inactive stops", async () => {
  await assert.rejects(
    startForMcp(async () => false),
    /начать запись/,
  );
  assert.throws(() => stopForMcp(() => false), /Нет активной/);
  assert.equal((await startForMcp(async () => true)).status, "recording");
  assert.equal(stopForMcp(() => true).stopping, true);
});
test("mirror preserves order and splits delayed chunks at the native limit", async () => {
  const data = Buffer.alloc(1024 * 1024 + 5);
  data[524288] = 1;
  data[data.length - 1] = 2;
  const parts: Buffer[] = [];
  await writeMirrorChunks(new Blob([data]), async (bytes) => {
    parts.push(Buffer.from(bytes));
  });
  assert.deepEqual(
    parts.map((p) => p.length),
    [524288, 524288, 5],
  );
  assert.deepEqual(Buffer.concat(parts), data);
});
