import assert from "node:assert/strict";
import { test } from "node:test";
import {
  saveMobileBlob,
  type MobileExportBridge,
} from "../src/lib/mobile-file-export";
test("mobile save cancellation does not access a file", async () => {
  const bridge: MobileExportBridge = {
    choose: async () => null,
    open: async () => {
      throw new Error("must not open");
    },
  };
  assert.equal(
    await saveMobileBlob(new Blob(["hello"]), "test.csv", bridge),
    false,
  );
});
test("mobile export writes bounded chunks and closes the selected file", async () => {
  const data = new Uint8Array(600000).fill(42);
  const chunks: number[] = [];
  let closed = false;
  const bridge: MobileExportBridge = {
    choose: async (name) => {
      assert.equal(name, "test.wav");
      return "file:///chosen";
    },
    open: async (path) => {
      assert.equal(path, "file:///chosen");
      return {
        write: async (bytes) => {
          assert.ok(bytes.every((byte) => byte === 42));
          chunks.push(bytes.length);
          return bytes.length;
        },
        close: async () => {
          closed = true;
        },
      };
    },
  };
  assert.equal(
    await saveMobileBlob(new Blob([data]), "test.wav", bridge),
    true,
  );
  assert.deepEqual(chunks, [262144, 262144, 75712]);
  assert.equal(closed, true);
});
test("failed mobile export never reports success and closes the handle", async () => {
  let closed = false;
  const bridge: MobileExportBridge = {
    choose: async () => "content://chosen",
    open: async () => ({
      write: async () => 0,
      close: async () => {
        closed = true;
      },
    }),
  };
  await assert.rejects(saveMobileBlob(new Blob(["test"]), "test.json", bridge));
  assert.ok(closed);
  await assert.rejects(
    saveMobileBlob(new Blob(["test"]), "../private.json", bridge),
  );
});
