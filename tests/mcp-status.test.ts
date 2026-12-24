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
