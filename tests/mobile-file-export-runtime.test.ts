import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { saveMobileBlob } from "../src/lib/mobile-file-export";

const SAVE = "plugin:dialog|save";
const OPEN = "plugin:fs|open";
const WRITE = "plugin:fs|write";
const CLOSE = "plugin:resources|close";
const RID = 71;
const CHUNK = 256 * 1024;
type Reply = (command: string, args: Record<string, unknown>) => unknown;

// Execute the installed Tauri JavaScript plugins, replacing only the native IPC boundary.
// No real webview, file picker, disk write, native permission or network access.
function withIpc(t: TestContext, reply: Reply) {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "window");
  const invoke = t.mock.fn(
    async (command: string, args: Record<string, unknown>) =>
      reply(command, args),
  );
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: { __TAURI_INTERNALS__: { invoke } },
  });
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis, "window", descriptor);
    else Reflect.deleteProperty(globalThis, "window");
  });
  return () => invoke.mock.calls.map((call) => call.arguments.slice(0, 2));
}

const chosen = "content://synthetic.provider/documents/selected%20report";
const name = "Ночной отчёт.csv";
const saveArgs = { options: { defaultPath: name } };
const openArgs = (path: string) => ({
  path,
  options: { write: true, create: true, truncate: true },
});

for (const path of [
  chosen,
  "file:///synthetic/Ночной%20отчёт.csv",
  "/synthetic/local/Отчёт с пробелами.csv",
]) {
  test(
    "native plugin IPC preserves the exact selected destination: " + path,
    async (t) => {
      const payload = new Uint8Array(CHUNK * 2 + 17);
      for (let i = 0; i < payload.length; i++) payload[i] = i % 251;
      const progress: number[] = [];
      let offset = 0;
      const calls = withIpc(t, (command, args) => {
        switch (command) {
          case SAVE:
            assert.deepEqual(args, saveArgs);
            return path;
          case OPEN:
            assert.deepEqual(args, openArgs(path));
            return RID;
          case WRITE: {
            assert.equal(args.rid, RID);
            assert.ok(args.data instanceof Uint8Array);
            assert.deepEqual(args.data, payload.slice(offset, offset + CHUNK));
            offset += args.data.length;
            return args.data.length;
          }
          case CLOSE:
            assert.deepEqual(args, { rid: RID });
            return null;
          default:
            assert.fail("unexpected IPC: " + command);
        }
      });
      assert.equal(
        await saveMobileBlob(new Blob([payload]), name, undefined, (value) =>
          progress.push(value),
        ),
        true,
      );
      assert.deepEqual(
        calls().map(([command]) => command),
        [SAVE, OPEN, WRITE, WRITE, WRITE, CLOSE],
      );
      assert.equal(offset, payload.length);
      assert.deepEqual(progress, [49, 99, 100]);
    },
  );
}

test("native picker cancellation performs no file IPC and emits no progress", async (t) => {
  const calls = withIpc(t, (command, args) => {
    assert.equal(command, SAVE);
    assert.deepEqual(args, saveArgs);
    return null;
  });
  assert.equal(
    await saveMobileBlob(new Blob(["synthetic"]), name, undefined, () =>
      assert.fail("unexpected progress"),
    ),
    false,
  );
  assert.deepEqual(calls(), [[SAVE, saveArgs]]);
});

test("rejected native dialog never opens a resource", async (t) => {
  const error = new Error("synthetic dialog denied");
  const calls = withIpc(t, (command) => {
    assert.equal(command, SAVE);
    throw error;
  });
  await assert.rejects(saveMobileBlob(new Blob(["synthetic"]), name), error);
  assert.deepEqual(calls(), [[SAVE, saveArgs]]);
});

test("native filesystem open failure never issues a write or an invalid close", async (t) => {
  const error = new Error("synthetic permission denied");
  const calls = withIpc(t, (command, args) => {
    if (command === SAVE) return chosen;
    assert.equal(command, OPEN);
    assert.deepEqual(args, openArgs(chosen));
    throw error;
  });
  await assert.rejects(saveMobileBlob(new Blob(["synthetic"]), name), error);
  assert.deepEqual(calls(), [
    [SAVE, saveArgs],
    [OPEN, openArgs(chosen)],
  ]);
});

for (const failure of ["short write", "disk IO exception"] as const) {
  test(
    "native " +
      failure +
      " stops further chunks, closes resource and preserves partial progress",
    async (t) => {
      const payload = new Uint8Array(CHUNK * 2 + 17).fill(37);
      const progress: number[] = [];
      let writes = 0;
      const error = new Error("synthetic ENOSPC");
      const calls = withIpc(t, (command, args) => {
        if (command === SAVE) return chosen;
        if (command === OPEN) return RID;
        assert.equal(args.rid, RID);
        if (command === CLOSE) return null;
        assert.equal(command, WRITE);
        assert.ok(args.data instanceof Uint8Array);
        assert.deepEqual(
          args.data,
          payload.slice(writes * CHUNK, (writes + 1) * CHUNK),
        );
        if (++writes === 1) return args.data.length;
        assert.equal(writes, 2);
        if (failure === "short write") return args.data.length - 1;
        throw error;
      });
      await assert.rejects(
        saveMobileBlob(new Blob([payload]), name, undefined, (value) =>
          progress.push(value),
        ),
        failure === "short write" ? /Исходная запись сохранена/ : error,
      );
      assert.deepEqual(
        calls().map(([command]) => command),
        [SAVE, OPEN, WRITE, WRITE, CLOSE],
      );
      assert.deepEqual(progress, [49]);
    },
  );
}

test("native zero-byte export still creates/truncates and closes exact selected resource", async (t) => {
  const calls = withIpc(t, (command) => {
    if (command === SAVE) return chosen;
    if (command === OPEN) return RID;
    assert.equal(command, CLOSE);
    return null;
  });
  assert.equal(await saveMobileBlob(new Blob(), name), true);
  assert.deepEqual(calls(), [
    [SAVE, saveArgs],
    [OPEN, openArgs(chosen)],
    [CLOSE, { rid: RID }],
  ]);
});

test("export does not resolve success before native close acknowledgment", async (t) => {
  let releaseClose!: () => void;
  let enteredClose!: () => void;
  const entered = new Promise<void>((resolve) => {
    enteredClose = resolve;
  });
  const pendingClose = new Promise<void>((resolve) => {
    releaseClose = resolve;
  });
  const calls = withIpc(t, (command, args) => {
    if (command === SAVE) return chosen;
    if (command === OPEN) return RID;
    if (command === WRITE) return (args.data as Uint8Array).length;
    assert.equal(command, CLOSE);
    enteredClose();
    return pendingClose;
  });
  let completed = false;
  const operation = saveMobileBlob(new Blob(["payload"]), name).then(
    (value) => {
      completed = true;
      return value;
    },
  );
  await entered;
  assert.equal(completed, false);
  releaseClose();
  assert.equal(await operation, true);
  assert.deepEqual(
    calls().map(([command]) => command),
    [SAVE, OPEN, WRITE, CLOSE],
  );
});

test("native close failure after successful write is not reported as export success", async (t) => {
  const error = new Error("synthetic close error");
  const calls = withIpc(t, (command, args) => {
    if (command === SAVE) return chosen;
    if (command === OPEN) return RID;
    if (command === WRITE) return (args.data as Uint8Array).length;
    assert.equal(command, CLOSE);
    throw error;
  });
  await assert.rejects(saveMobileBlob(new Blob(["payload"]), name), error);
  assert.deepEqual(
    calls().map(([command]) => command),
    [SAVE, OPEN, WRITE, CLOSE],
  );
});

test("throwing progress observer releases native resource without continuing writes", async (t) => {
  const error = new Error("synthetic observer error");
  const calls = withIpc(t, (command, args) => {
    if (command === SAVE) return chosen;
    if (command === OPEN) return RID;
    if (command === WRITE) return (args.data as Uint8Array).length;
    assert.equal(command, CLOSE);
    return null;
  });
  await assert.rejects(
    saveMobileBlob(
      new Blob([new Uint8Array(CHUNK + 1)]),
      name,
      undefined,
      () => {
        throw error;
      },
    ),
    error,
  );
  assert.deepEqual(
    calls().map(([command]) => command),
    [SAVE, OPEN, WRITE, CLOSE],
  );
});

test("invalid traversal file suggestion rejected before any Tauri IPC", async (t) => {
  const calls = withIpc(t, () =>
    assert.fail("invalid name must never reach native dialog"),
  );
  await assert.rejects(
    saveMobileBlob(new Blob(["synthetic"]), "../outside.csv"),
    /Недопустимое имя/,
  );
  assert.deepEqual(calls(), []);
});
