import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:net";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  parseReply,
  callRunningApp,
  compactStatus,
} from "../scripts/app-bridge.mjs";
import { uiTestNames, uiPassed } from "../scripts/ui-test-cases.mjs";
import { testCounter } from "../scripts/qa-output.mjs";

const request = {
  id: "test",
  method: "navigation.go",
  params: { page: "overview" },
};
const reply = (result: unknown, method = request.method) =>
  parseReply(Buffer.from(JSON.stringify({ id: request.id, result })), {
    ...request,
    method,
  });
const status = { page: "overview", loaded: true, mode: "idle" };

test("legacy status omits arbitrary fields and keeps a stable summary", () => {
  const value = compactStatus({
    ...status,
    activeRecordingId: "secret",
    alarm: {
      customAudioName: "secret",
      customAudioData: "secret",
      extraSchedules: [{ enabled: true, label: "secret" }],
    },
    other: "secret",
  });
  assert.doesNotMatch(JSON.stringify(value), /secret/);
  assert.equal(value.alarm?.activeScheduleCount, 1);
  assert.equal(value.hasActiveRecording, true);
  assert.deepEqual(compactStatus(JSON.parse(JSON.stringify(value))), value);
});
test("status from a legacy desktop can exceed one megabyte only on input", async () => {
  const large = { ...status, alarm: { customAudioData: "x".repeat(1200000) } };
  await withSocket(async (socket) => {
    const result = await callRunningApp(socket, "app.status");
    assert.ok(JSON.stringify(result).length < 1024);
    const settings = await callRunningApp(socket, "settings.get");
    assert.deepEqual(settings.alarm, {});
    await assert.rejects(
      callRunningApp(socket, "recordings.list"),
      /слишком большой/,
    );
  }, large);
});
async function withSocket(
  run: (socket: string) => Promise<void>,
  payload?: unknown,
) {
  const dir = await mkdtemp(path.join(tmpdir(), "bridge-"));
  const endpoint = path.join(dir, "test.sock");
  const server = createServer((client) => {
    client.on("error", () => {});
    client.once("data", (data) => {
      const { id } = JSON.parse(data.toString());
      if (payload) client.end(JSON.stringify({ id, result: payload }) + "\n");
      else {
        const timer = setInterval(() => client.write(" "), 10);
        client.once("close", () => clearInterval(timer));
      }
    });
  });
  try {
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(endpoint, resolve);
    });
    await run(endpoint);
  } finally {
    server.close();
    await rm(dir, { recursive: true, force: true });
  }
}
test("a trickle of bytes cannot extend the bridge deadline", async () => {
  await withSocket(async (endpoint) => {
    await assert.rejects(
      callRunningApp(endpoint, "app.status", {}, undefined, 100),
      /Timed out/,
    );
  });
});
test("MCP cancellation stops waiting for a stalled reply", async () => {
  await withSocket(async (endpoint) => {
    const c = new AbortController();
    const task = callRunningApp(endpoint, "app.status", {}, c.signal, 1000);
    setTimeout(() => c.abort(), 40);
    await assert.rejects(task, /отменён/);
  });
});
test("navigation rejects stale, missing and malformed replies", () => {
  assert.throws(() => reply({ page: "record" }), /экран/);
  assert.throws(() => reply(null), /результата/);
  assert.throws(() => reply({ error: "" }), /Ошибка команды/);
  assert.throws(() => reply({}, "app.status"), /статус/);
});
test("malformed frames do not disclose JSON fragments or replace invalid UTF-8", () => {
  assert.throws(
    () => parseReply(Buffer.from('{"id":"test","result":SECRET}'), request),
    { message: "Некорректный JSON или UTF-8 в ответе ХрапаНет." },
  );
  assert.throws(() => parseReply(Buffer.from([0xff]), request), /UTF-8/);
});
test("legacy settings replies never echo custom audio or acknowledge failed saves", () => {
  assert.deepEqual(
    reply(
      { alarm: { enabled: true, customAudioData: "secret" } },
      "settings.get",
    ),
    { alarm: { enabled: true } },
  );
  assert.deepEqual(
    reply({ saved: true, settings: { name: "secret" } }, "settings.update"),
    { saved: true },
  );
  assert.throws(
    () => reply({ saved: false }, "settings.update"),
    /не подтверждено/,
  );
});
test("non-ASCII data survives the socket parser", () => {
  assert.deepEqual(reply({ label: "Я" }, "recordings.get"), { label: "Я" });
});
test("UI runner ignores commented tests and rejects false file-only successes", () => {
  assert.deepEqual(
    uiTestNames("// test('skip')\ntest('one',()=>{});test(`two`,()=>{});"),
    ["one", "two"],
  );
  assert.throws(() => uiTestNames("test('dup');test('dup')"), /unique/);
  assert.equal(
    uiPassed({ status: 0, stdout: "ok 1 - tests/ui.test.tsx" }, "one"),
    false,
  );
  assert.equal(
    uiPassed({ status: 0, stdout: "ok 1 - one # SKIP" }, "one"),
    false,
  );
  assert.equal(uiPassed({ status: 0, stdout: "ok 1 - one" }, "one"), true);
});
test("QA counts UI, alarm and core results before log truncation", () => {
  const count = testCounter();
  count.append("UI tests: 27/28 passed\n# pa");
  count.append("ss 23\n" + "x".repeat(30000) + "\nℹ pass 186\nℹ skipped 2");
  assert.deepEqual(count.finish(), {
    passed: 236,
    failed: 1,
    skipped: 2,
    cancelled: 0,
    todo: 0,
  });
});
