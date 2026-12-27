import assert from "node:assert/strict";
import { after, afterEach, test } from "node:test";
import React from "react";
import { JSDOM } from "jsdom";

const dom = new JSDOM("<!doctype html><html lang='ru'><body></body></html>", {
  url: "https://archive.test/",
  pretendToBeVisual: true,
});
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  Node: dom.window.Node,
  HTMLElement: dom.window.HTMLElement,
  Event: dom.window.Event,
  MouseEvent: dom.window.MouseEvent,
  IS_REACT_ACT_ENVIRONMENT: true,
});
Object.defineProperty(globalThis, "navigator", {
  configurable: true,
  value: dom.window.navigator,
});
const originalFetch = globalThis.fetch;
const testing = awaitImport();
async function awaitImport() {
  const [library, uploader, psg, model] = await Promise.all([
    import("@testing-library/react"),
    import("../src/app/archive-uploader"),
    import("../src/app/upload/page"),
    import("../src/app/model-upload/page"),
  ]);
  return {
    ...library,
    ArchiveUploader: uploader.ArchiveUploader,
    PsgPage: psg.default,
    ModelPage: model.default,
  };
}
afterEach(async () => {
  (await testing).cleanup();
  globalThis.fetch = originalFetch;
});
after(() => dom.window.close());

function zip(name = "fixture.ZIP", bytes = 31) {
  // A synthetic ZIP end-of-central-directory record with optional comment,
  // no archived audio, models, personal files or external data.
  const data = new Uint8Array(bytes);
  if (bytes >= 4) data.set([0x50, 0x4b, 0x05, 0x06]);
  if (bytes >= 22) data[20] = bytes - 22;
  return new dom.window.File([data], name, { type: "application/zip" });
}
type FetchCall = { url: string; options?: RequestInit };
type Reply = (call: FetchCall, index: number) => Promise<Response> | Response;
const json = (value: unknown, ok = true): Response =>
  ({ ok, json: async () => value }) as Response;
function fakeFetch(reply: Reply) {
  const calls: FetchCall[] = [];
  globalThis.fetch = async (input, options) => {
    const call = { url: String(input), options };
    calls.push(call);
    return reply(call, calls.length - 1);
  };
  return calls;
}
async function renderUploader() {
  const { render, ArchiveUploader, screen, fireEvent, waitFor, act } =
    await testing;
  render(
    <ArchiveUploader
      title="Fixture uploader"
      apiPrefix="/api/psg-upload"
      successPath="training-data/fixture.zip"
      description="Synthetic archive only"
      fieldLabel="Fixture archive"
    />,
  );
  const input = screen.getByLabelText("Fixture archive") as HTMLInputElement;
  const button = screen.getByRole("button", {
    name: /Загрузить архив/,
  }) as HTMLButtonElement;
  const select = (file: File | null) =>
    fireEvent.change(input, { target: { files: file ? [file] : [] } });
  const click = () => fireEvent.click(button);
  return { input, button, select, click, screen, fireEvent, waitFor, act };
}
function requestBody(call: FetchCall) {
  assert.equal(call.options?.method, "POST");
  assert.deepEqual(call.options?.headers, {
    "Content-Type": "application/json",
  });
  return JSON.parse(String(call.options?.body));
}

test("archive uploader starts idle, empty selection cannot make HTTP request", async () => {
  const calls = fakeFetch(() => {
    throw new Error("unexpected request");
  });
  const { button, select, click, screen, input } = await renderUploader();
  assert.equal(button.disabled, true);
  assert.match(input.accept, /\.zip/);
  assert.equal(screen.queryByRole("progressbar"), null);
  select(null);
  click();
  assert.equal(calls.length, 0);
  assert.equal(screen.queryByRole("alert"), null);
});
for (const [label, build, pattern] of [
  ["wrong extension", () => zip("fixture.tar"), /расширением .zip/],
  ["double extension", () => zip("fixture.zip.exe"), /расширением .zip/],
  ["zero bytes", () => zip("fixture.zip", 0), /от 22 байт/],
  ["21 bytes", () => zip("fixture.zip", 21), /от 22 байт/],
  [
    "over 800 MiB",
    () => {
      const file = zip();
      Object.defineProperty(file, "size", { value: 800 * 1024 * 1024 + 1 });
      return file;
    },
    /до 800 МиБ/,
  ],
] as const) {
  test("archive uploader rejects " + label + " without network", async () => {
    const calls = fakeFetch(() => {
      throw new Error("unexpected request");
    });
    const { button, select, click, screen } = await renderUploader();
    select(build());
    assert.match(screen.getByRole("alert").textContent ?? "", pattern);
    assert.equal(button.disabled, true);
    click();
    assert.equal(calls.length, 0);
  });
}
test("archive uploader accepts exact size bounds and clears earlier error on valid selection", async () => {
  const { button, select, screen } = await renderUploader();
  select(zip("invalid.txt"));
  assert.ok(screen.getByRole("alert"));
  select(zip("empty.zip", 22));
  assert.equal(button.disabled, false);
  assert.equal(screen.queryByRole("alert"), null);
  assert.equal(
    (screen.getByRole("progressbar") as HTMLProgressElement).value,
    0,
  );
  const file = zip();
  Object.defineProperty(file, "size", { value: 800 * 1024 * 1024 });
  select(file);
  assert.equal(button.disabled, false);
  assert.match(screen.getByText(/fixture.ZIP/).textContent ?? "", /800.0 МиБ/);
  select(null);
  assert.equal(button.disabled, true);
});

test("archive uploader posts exact chunk sequence, encodes upload ID and disables duplicate upload while busy", async () => {
  const id = "id /?&#ж";
  const encoded = encodeURIComponent(id);
  let unblock!: (response: Response) => void;
  let releaseSecond!: (response: Response) => void;
  const first = new Promise<Response>((resolve) => {
    unblock = resolve;
  });
  const second = new Promise<Response>((resolve) => {
    releaseSecond = resolve;
  });
  const calls = fakeFetch((call, index) => {
    if (index === 0) return first;
    if (index === 2) return second;
    if (call.url.includes("/finish"))
      return json({ path: "training-data/synthetic.zip", bytes: 31 });
    return json({});
  });
  const { button, select, click, screen, input, waitFor, act } =
    await renderUploader();
  select(zip());
  click();
  click();
  assert.equal(calls.length, 1);
  assert.equal(button.disabled, true);
  assert.equal(input.disabled, true);
  assert.match(screen.getByRole("status").textContent ?? "", /Подготавливаем/);
  assert.deepEqual(requestBody(calls[0]), {
    filename: "fixture.ZIP",
    size: 31,
  });
  await act(async () => unblock(json({ uploadId: id, chunkBytes: 10 })));
  await waitFor(() => assert.equal(calls.length, 3));
  assert.equal(
    (screen.getByRole("progressbar") as HTMLProgressElement).value,
    1000 / 31,
  );
  assert.match(screen.getByRole("status").textContent ?? "", /часть 2 из 4/);
  await act(async () => releaseSecond(json({})));
  await waitFor(() =>
    assert.match(
      screen.getByRole("status").textContent ?? "",
      /Загрузка завершена/,
    ),
  );
  assert.equal(calls.length, 6);
  assert.equal(calls[0].url, "/api/psg-upload/start");
  for (let i = 0; i < 4; i++) {
    const call = calls[i + 1];
    assert.equal(
      call.url,
      "/api/psg-upload/chunk?uploadId=" + encoded + "&index=" + i,
    );
    assert.equal(call.options?.method, "POST");
    assert.deepEqual(call.options?.headers, {
      "Content-Type": "application/octet-stream",
    });
    assert.equal((call.options?.body as Blob).size, i === 3 ? 1 : 10);
  }
  assert.equal(calls[5].url, "/api/psg-upload/finish?uploadId=" + encoded);
  assert.deepEqual(requestBody(calls[5]), {});
  assert.match(
    screen.getByRole("status").textContent ?? "",
    /training-data\/synthetic.zip/,
  );
  assert.equal(screen.queryByRole("progressbar"), null);
  assert.equal(button.disabled, true);
  assert.equal(input.disabled, false);
  assert.equal(input.value, "");
});

for (const [label, startReply, validId] of [
  ["missing ID", { chunkBytes: 8 }, false],
  ["empty ID", { uploadId: "", chunkBytes: 8 }, false],
  ["whitespace ID", { uploadId: "   ", chunkBytes: 8 }, false],
  ["numeric ID", { uploadId: 123, chunkBytes: 8 }, false],
  ["object ID", { uploadId: {}, chunkBytes: 8 }, false],
  ["null reply", null, false],
  ["missing size", { uploadId: "id" }, true],
  ["zero size", { uploadId: "id", chunkBytes: 0 }, true],
  ["NaN size", { uploadId: "id", chunkBytes: NaN }, true],
] as const) {
  test("archive uploader rejects incomplete start reply " + label, async () => {
    const calls = fakeFetch(() => json(startReply));
    const { select, click, screen, waitFor, button, input } =
      await renderUploader();
    select(zip());
    click();
    await waitFor(() =>
      assert.match(
        screen.getByRole("alert").textContent ?? "",
        /Сервер не подтвердил/,
      ),
    );
    assert.deepEqual(
      calls.map((call) => call.url),
      validId
        ? ["/api/psg-upload/start", "/api/psg-upload/abort?uploadId=id"]
        : ["/api/psg-upload/start"],
    );
    assert.equal(button.disabled, false);
    assert.equal(input.disabled, false);
    assert.equal(
      (screen.getByRole("progressbar") as HTMLProgressElement).value,
      0,
    );
  });
}

// Keep malformed sizes bounded even against the old implementation.
for (const [label, chunkBytes] of [
  ["negative", -8],
  ["non-finite", Infinity],
  ["fractional", 8.5],
  ["numeric string", "8"],
  ["above max", 8 * 1024 * 1024 + 1],
  ["unsafe huge", Number.MAX_SAFE_INTEGER + 1],
] as const) {
  test(
    "archive uploader must not complete on invalid chunk byte count " + label,
    async () => {
      const calls = fakeFetch((call) =>
        call.url.endsWith("/start")
          ? json({ uploadId: "bad /?", chunkBytes })
          : json({}),
      );
      const { select, click, screen, waitFor, button, input } =
        await renderUploader();
      select(zip());
      click();
      await waitFor(() => assert.ok(screen.getByRole("alert")));
      assert.deepEqual(
        calls.map((call) => call.url),
        [
          "/api/psg-upload/start",
          "/api/psg-upload/abort?uploadId=" + encodeURIComponent("bad /?"),
        ],
      );
      assert.doesNotMatch(
        screen.getByRole("status").textContent ?? "",
        /Загрузка завершена/,
      );
      assert.equal(button.disabled, false);
      assert.equal(input.disabled, false);
      assert.equal(
        (screen.getByRole("progressbar") as HTMLProgressElement).value,
        0,
      );
    },
  );
}

test("archive uploader accepts server's exact 8 MiB block limit", async () => {
  const calls = fakeFetch((call) =>
    call.url.endsWith("/start")
      ? json({ uploadId: "id", chunkBytes: 8 * 1024 * 1024 })
      : json({}),
  );
  const { select, click, screen, waitFor } = await renderUploader();
  select(zip());
  click();
  await waitFor(() =>
    assert.match(
      screen.getByRole("status").textContent ?? "",
      /Загрузка завершена/,
    ),
  );
  assert.deepEqual(
    calls.map((call) => call.url),
    [
      "/api/psg-upload/start",
      "/api/psg-upload/chunk?uploadId=id&index=0",
      "/api/psg-upload/finish?uploadId=id",
    ],
  );
  assert.equal((calls[1].options?.body as Blob).size, 31);
});

test("archive uploader aborts invalid start metadata and retries with fresh valid ID", async () => {
  let first = true;
  const calls = fakeFetch((call) =>
    call.url.endsWith("/start")
      ? json({
          uploadId: first ? "bad" : "good",
          chunkBytes: first ? 0 : 8 * 1024 * 1024,
        })
      : json({}),
  );
  const { select, click, screen, waitFor, button } = await renderUploader();
  select(zip());
  click();
  await waitFor(() => assert.ok(screen.getByRole("alert")));
  assert.equal(button.disabled, false);
  first = false;
  click();
  await waitFor(() =>
    assert.match(
      screen.getByRole("status").textContent ?? "",
      /Загрузка завершена/,
    ),
  );
  assert.equal(screen.queryByRole("alert"), null);
  assert.deepEqual(
    calls.map((call) => call.url),
    [
      "/api/psg-upload/start",
      "/api/psg-upload/abort?uploadId=bad",
      "/api/psg-upload/start",
      "/api/psg-upload/chunk?uploadId=good&index=0",
      "/api/psg-upload/finish?uploadId=good",
    ],
  );
});

for (const [label, errorResponse, pattern] of [
  [
    "disabled default",
    () => json({ error: "Загрузка отключена" }, false),
    /Загрузка отключена/,
  ],
  ["generic HTTP rejection", () => json({}, false), /Ошибка запроса/],
  [
    "malformed JSON",
    () =>
      ({
        ok: true,
        json: async () => {
          throw new SyntaxError("bad JSON");
        },
      }) as unknown as Response,
    /bad JSON/,
  ],
  [
    "transport rejection",
    () => {
      throw new Error("offline");
    },
    /offline/,
  ],
  [
    "non-Error rejection",
    () => {
      throw "offline";
    },
    /Загрузка не удалась/,
  ],
] as const) {
  test(
    "archive uploader start failure " + label + " sends no abort or chunk",
    async () => {
      const calls = fakeFetch(() => errorResponse());
      const { button, input, select, click, screen, waitFor } =
        await renderUploader();
      select(zip());
      click();
      await waitFor(() =>
        assert.match(screen.getByRole("alert").textContent ?? "", pattern),
      );
      assert.equal(input.disabled, false);
      assert.equal(button.disabled, false);
      assert.equal(calls.length, 1);
    },
  );
}
for (const failedPhase of ["chunk", "finish"] as const) {
  test(
    "archive uploader " +
      failedPhase +
      " failure aborts exactly once and allows retry",
    async () => {
      let fail = true;
      const calls = fakeFetch((call) => {
        if (call.url.includes("/start"))
          return json({ uploadId: fail ? "first" : "retry", chunkBytes: 16 });
        if (call.url.includes("/abort"))
          return json({ error: "abort unavailable" }, false);
        if (fail && call.url.includes("/" + failedPhase))
          return json({}, false);
        return json({});
      });
      const { select, click, screen, waitFor, button } = await renderUploader();
      select(zip());
      click();
      await waitFor(() => assert.ok(screen.getByRole("alert")));
      assert.match(
        screen.getByRole("alert").textContent ?? "",
        /Попробуйте ещё раз|попробовать ещё раз/,
      );
      assert.equal(
        calls.filter((call) => call.url.includes("/abort")).length,
        1,
      );
      const abort = calls.find((call) => call.url.includes("/abort"))!;
      assert.equal(abort.url, "/api/psg-upload/abort?uploadId=first");
      assert.deepEqual(requestBody(abort), {});
      assert.equal(button.disabled, false);
      fail = false;
      click();
      await waitFor(() =>
        assert.match(
          screen.getByRole("status").textContent ?? "",
          /Загрузка завершена/,
        ),
      );
      assert.equal(screen.queryByRole("alert"), null);
      assert.match(
        screen.getByRole("status").textContent ?? "",
        /training-data\/fixture.zip/,
      );
      assert.equal(
        calls.filter((call) => call.url.includes("/start")).length,
        2,
      );
      assert.equal(
        calls.filter((call) => call.url.includes("/abort")).length,
        1,
      );
    },
  );
}

for (const [label, title, field, prefix, successPath] of [
  [
    "PSG",
    "Загрузка PSG-Audio v3",
    "ZIP-архив PSG-Audio (до 800 МиБ)",
    "/api/psg-upload",
    "training-data/psg-prepared.zip",
  ],
  [
    "AST",
    "Загрузка AST v6.2",
    "Архив модели (до 800 МиБ)",
    "/api/model-upload",
    "training-data/model-uploads/snore-v6.2-mac.zip",
  ],
] as const) {
  test(
    "developer route " +
      label +
      " metadata, endpoint, and local fallback success path",
    async () => {
      const { render, screen, fireEvent, waitFor, PsgPage, ModelPage } =
        await testing;
      const calls = fakeFetch((call) =>
        call.url.endsWith("/start")
          ? json({ uploadId: "id", chunkBytes: 32 })
          : json({}),
      );
      render(label === "PSG" ? <PsgPage /> : <ModelPage />);
      assert.equal(
        screen.getByRole("heading", { level: 1 }).textContent,
        title,
      );
      const input = screen.getByLabelText(field);
      fireEvent.change(input, { target: { files: [zip()] } });
      fireEvent.click(screen.getByRole("button", { name: /Загрузить архив/ }));
      await waitFor(() =>
        assert.match(
          screen.getByRole("status").textContent ?? "",
          new RegExp(successPath.replaceAll(".", "\\.")),
        ),
      );
      assert.deepEqual(
        calls.map((call) => call.url),
        [
          prefix + "/start",
          prefix + "/chunk?uploadId=id&index=0",
          prefix + "/finish?uploadId=id",
        ],
      );
      assert.match(
        screen.getByText(/Архив сохраняется вне Git/).textContent ?? "",
        /локальную рабочую область/,
      );
    },
  );
}
