import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import {
  listNativeWakeAlarms,
  parseWakeAlarmList,
  parseWakeAlarmStatus,
  readNativeWakeAlarmStatus,
  validWakeAlarmRule,
  type WakeAlarmReadBridge,
} from "../src/lib/native-wake-alarm";

const rule = {
  id: "f28c7770-9c36-4af0-9fa0-560095a3ca15",
  time: "07:30",
  repeatDays: [0, 3, 6],
};
const registered = {
  mode: "alarmKit",
  authorization: "authorized",
  state: "scheduled",
  pendingCount: 1,
};
const reminder = {
  mode: "legacyReminder",
  authorization: "authorized",
  state: "reminderScheduled",
  pendingCount: 3,
};
const unavailable = {
  mode: "unavailable",
  authorization: "unavailable",
  state: "unavailable",
};
const failed = { ...unavailable, state: "failed" };

test("weekly rule rejects malformed, zero, noncanonical UUID, time, repeated, sparse or out-of-range days", () => {
  assert.ok(validWakeAlarmRule(rule));
  for (const id of [
    "",
    "../id",
    rule.id.toUpperCase(),
    "00000000-0000-0000-0000-000000000000",
    `${rule.id}\n`,
  ])
    assert.ok(!validWakeAlarmRule({ ...rule, id }));
  for (const time of ["24:00", "7:30", "07:60", "07:30\n", "garbage"])
    assert.ok(!validWakeAlarmRule({ ...rule, time }));
  for (const repeatDays of [
    [],
    [0, 0],
    [-1],
    [7],
    [0.5],
    Array<number>(1),
    [0, , 2],
  ])
    assert.ok(!validWakeAlarmRule({ ...rule, repeatDays }));
  assert.ok(
    validWakeAlarmRule({
      ...rule,
      time: "23:59",
      repeatDays: [0, 1, 2, 3, 4, 5, 6],
    }),
  );
  assert.ok(!validWakeAlarmRule({ ...rule, confirmed: true }));
});

test("status preserves native, legacy and unavailable semantics without claiming delivery", () => {
  assert.deepEqual(parseWakeAlarmStatus(registered), registered);
  assert.deepEqual(parseWakeAlarmStatus(reminder), reminder);
  assert.deepEqual(
    parseWakeAlarmStatus({ ...registered, mode: "androidExactAlarm" }),
    { ...registered, mode: "androidExactAlarm" },
  );
  assert.deepEqual(parseWakeAlarmStatus(unavailable), unavailable);
  assert.deepEqual(
    parseWakeAlarmStatus({
      mode: "alarmKit",
      authorization: "denied",
      state: "permissionRequired",
    }),
    { mode: "alarmKit", authorization: "denied", state: "permissionRequired" },
  );
});

test("malformed or contradictory native statuses fail closed", () => {
  for (const value of [
    null,
    [],
    {},
    { ...registered, mode: "legacyReminder" },
    { ...registered, mode: "unavailable" },
    { ...registered, authorization: "denied" },
    { ...registered, pendingCount: 0 },
    { ...registered, pendingCount: NaN },
    { ...registered, pendingCount: null },
    { ...registered, pendingCount: 0.1 },
    { ...registered, pendingCount: undefined },
    { ...unavailable, state: "idle" },
  ])
    assert.equal(parseWakeAlarmStatus(value), null);
});

test("list returns only typed registrations and detects conflicting or malformed entries", () => {
  const entry = { ...rule, state: "scheduled" };
  assert.deepEqual(parseWakeAlarmList({ ...registered, alarms: [entry] }), {
    ...registered,
    alarms: [entry],
  });
  const conflict = {
    ...registered,
    state: "conflict",
    alarms: [{ id: rule.id, state: "conflict" }],
  };
  assert.deepEqual(parseWakeAlarmList(conflict), conflict);
  assert.deepEqual(parseWakeAlarmList({ ...unavailable, alarms: [] }), {
    ...unavailable,
    alarms: [],
  });
  for (const value of [
    { ...registered },
    { ...registered, alarms: [] },
    { ...registered, alarms: [entry, entry] },
    { ...registered, alarms: [{ ...entry, repeatDays: [1, 1] }] },
    { ...registered, alarms: [{ ...entry, state: "reminderScheduled" }] },
    { ...registered, alarms: [{ id: rule.id, state: "conflict" }] },
    { ...unavailable, alarms: [entry] },
  ])
    assert.equal(parseWakeAlarmList(value), null);
});

test("read-only client uses exact arguments once and never invokes on malformed input", async () => {
  const calls: unknown[] = [];
  const bridge: WakeAlarmReadBridge = {
    status: async (payload) => {
      calls.push(payload);
      return registered;
    },
    list: async () => {
      calls.push("list");
      return { ...registered, alarms: [{ ...rule, state: "scheduled" }] };
    },
  };
  assert.deepEqual(
    await readNativeWakeAlarmStatus(undefined, bridge),
    registered,
  );
  assert.deepEqual(await readNativeWakeAlarmStatus(rule, bridge), registered);
  assert.deepEqual(
    await readNativeWakeAlarmStatus({ ...rule, time: "bad" }, bridge),
    failed,
  );
  assert.equal((await listNativeWakeAlarms(bridge)).alarms.length, 1);
  assert.deepEqual(calls, [{}, rule, "list"]);
});

test("IPC error is unknown rather than fake idle; plain browser never calls native", async () => {
  const bridge: WakeAlarmReadBridge = {
    status: async () => {
      throw new Error("denied by capability");
    },
    list: async () => {
      throw new Error("denied by capability");
    },
  };
  assert.deepEqual(await readNativeWakeAlarmStatus(undefined, bridge), failed);
  assert.deepEqual(await listNativeWakeAlarms(bridge), {
    ...failed,
    alarms: [],
  });
  assert.deepEqual(await readNativeWakeAlarmStatus(), unavailable);
  assert.deepEqual(await listNativeWakeAlarms(), {
    ...unavailable,
    alarms: [],
  });
});

test("all native selectors and Rust registrations match; base manifests do not enable wake commands", () => {
  const base = "src-tauri/plugins/tauri-plugin-night-recorder";
  const build = readFileSync(`${base}/build.rs`, "utf8");
  const registration = readFileSync(`${base}/src/lib.rs`, "utf8");
  const mobile = readFileSync(`${base}/src/mobile.rs`, "utf8");
  const desktop = readFileSync(`${base}/src/desktop.rs`, "utf8");
  const swift = readFileSync(`${base}/ios/Sources/ExamplePlugin.swift`, "utf8");
  const kotlin = readFileSync(
    `${base}/android/src/main/java/ExamplePlugin.kt`,
    "utf8",
  );
  const commands = [
    "status",
    "request_authorization",
    "schedule",
    "cancel",
    "list",
  ];
  for (const name of commands) {
    const snake = `wake_alarm_${name}`;
    const camel = snake.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
    assert.ok(build.includes(`"${snake}"`));
    assert.ok(registration.includes(`commands::${snake}`));
    assert.ok(mobile.includes(`"${camel}"`));
    assert.ok(desktop.includes(`fn ${snake}`));
    assert.ok(swift.includes(`func ${camel}`));
    assert.ok(kotlin.includes(`fun ${camel}`));
  }
  const permissions = readFileSync(`${base}/permissions/default.toml`, "utf8");
  assert.doesNotMatch(permissions, /wake-alarm/);
  for (const path of readdirSync("src-tauri/capabilities")) {
    if (path.endsWith(".json"))
      assert.doesNotMatch(
        readFileSync(`src-tauri/capabilities/${path}`, "utf8"),
        /wake-alarm/,
      );
  }
  const example = JSON.parse(
    readFileSync("docs/examples/native-wake-alarm.capability.json", "utf8"),
  );
  assert.equal(example.permissions.length, 5);
  assert.deepEqual(example.platforms, ["iOS", "android"]);
  assert.deepEqual(example.windows, ["main"]);
  const client = readFileSync("src/lib/native-wake-alarm.ts", "utf8");
  assert.doesNotMatch(
    client,
    /plugin:night-recorder\|wake_alarm_(?:schedule|cancel|request_authorization)/,
  );
});
