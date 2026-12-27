import assert from "node:assert/strict";
import { test } from "node:test";
import { IDBFactory, IDBKeyRange } from "fake-indexeddb";
import { JSDOM } from "jsdom";
import {
  saveMobileBlob,
  type MobileExportBridge,
} from "../src/lib/mobile-file-export";
import {
  printLocalMobileReport,
  serializePrintReport,
} from "../src/lib/mobile-print-report";
import {
  journalBackupFileName,
  nightReportFileName,
  recordingAudioFileName,
} from "../src/lib/export-names";
import {
  applySettingsPatch,
  reconcileSettingsAfterSave,
  reconcileStartupSnapshot,
  settingsPatchBetween,
  type AppSettingsPatch,
} from "../src/lib/settings-sync";
import {
  createRecording,
  DEFAULT_SETTINGS,
  exportRecording,
  getLocalBackupSnapshot,
  getRecording,
  getSettings,
  saveJournal,
  savePart,
  saveSettings,
  type AppSettings,
  type Recording,
} from "../src/lib/recordings";

const CHUNK = 256 * 1024;
const timestamp = new Date(2026, 11, 27, 4, 5, 6, 7).getTime();

function exportHarness(path: string | null = "content://qa/chosen") {
  const calls: string[] = [];
  const chunks: Uint8Array[] = [];
  const progress: number[] = [];
  const bridge: MobileExportBridge = {
    choose: async (name) => {
      calls.push("choose:" + name);
      return path;
    },
    open: async (selected) => {
      calls.push("open:" + selected);
      return {
        write: async (bytes) => {
          calls.push("write");
          chunks.push(bytes.slice());
          return bytes.length;
        },
        close: async () => {
          calls.push("close");
        },
      };
    },
  };
  return { bridge, calls, chunks, progress };
}

const rejectedNames = [
  ["empty", ""],
  ["current directory", "."],
  ["parent directory", ".."],
  ["Unix absolute", "/private.wav"],
  ["relative traversal", "../private.wav"],
  ["nested Unix path", "night/part.wav"],
  ["Windows absolute", "C:\\private.wav"],
  ["backslash traversal", "..\\private.wav"],
  ["null character", "night\u0000.wav"],
  ["new line", "night\n.wav"],
  ["tab character", "night\t.wav"],
  ["unit separator", "night\u001f.wav"],
] as const;
for (const [label, name] of rejectedNames) {
  test(
    "mobile export rejects " + label + " before opening the picker",
    async () => {
      const { bridge, calls } = exportHarness();
      await assert.rejects(
        saveMobileBlob(new Blob(["QA"]), name, bridge),
        /Недопустимое имя/,
      );
      assert.deepEqual(calls, []);
    },
  );
}
for (const [label, path] of [
  ["null cancellation", null],
  ["empty destination", ""],
] as const) {
  test(
    "mobile export " + label + " makes no write or progress callback",
    async () => {
      const { bridge, calls, progress } = exportHarness(path);
      assert.equal(
        await saveMobileBlob(new Blob(["QA"]), "night.json", bridge, (n) =>
          progress.push(n),
        ),
        false,
      );
      assert.deepEqual(calls, ["choose:night.json"]);
      assert.deepEqual(progress, []);
    },
  );
}
for (const [label, name, path] of [
  [
    "Android content URI",
    "night.wav",
    "content://qa.provider/tree/primary%3ADocuments/document/42",
  ],
  ["iOS Files URI", "Отчёт ночи.csv", "file:///private/QA%20Files/out.csv"],
  ["path with spaces", "night with space.json", "/QA Files/Отчёт.json"],
  ["Unicode composed filename", "Ночь-é-🌙.json", "content://qa/selected"],
] as const) {
  test(
    "mobile export uses exactly the " + label + " returned by the user picker",
    async () => {
      const { bridge, calls, chunks } = exportHarness(path);
      assert.equal(await saveMobileBlob(new Blob(["QA"]), name, bridge), true);
      assert.deepEqual(calls, [
        "choose:" + name,
        "open:" + path,
        "write",
        "close",
      ]);
      assert.equal(new TextDecoder().decode(chunks[0]), "QA");
    },
  );
}
for (const size of [
  0,
  1,
  CHUNK - 1,
  CHUNK,
  CHUNK + 1,
  2 * CHUNK,
  2 * CHUNK + 1,
  3 * CHUNK + 37,
]) {
  test(
    "mobile export preserves all " +
      size +
      " bytes exactly at chunk boundaries",
    async () => {
      const { bridge, calls, chunks, progress } = exportHarness();
      const bytes = Uint8Array.from(
        { length: size },
        (_, i) => (i * 17 + 231) % 256,
      );
      assert.equal(
        await saveMobileBlob(new Blob([bytes]), "synthetic.wav", bridge, (n) =>
          progress.push(n),
        ),
        true,
      );
      assert.equal(calls.filter((call) => call === "close").length, 1);
      assert.equal(calls.at(-1), "close");
      assert.equal(chunks.length, Math.ceil(size / CHUNK));
      assert.ok(
        chunks.every((chunk) => chunk.length > 0 && chunk.length <= CHUNK),
      );
      assert.deepEqual(Buffer.concat(chunks), Buffer.from(bytes));
      let written = 0;
      assert.deepEqual(
        progress,
        chunks.map((chunk) => {
          written += chunk.length;
          return Math.floor((written * 100) / size);
        }),
      );
    },
  );
}
for (const [label, reported] of [
  ["zero", 0],
  ["one-byte short", CHUNK - 1],
  ["over-reported", CHUNK + 1],
  ["negative", -1],
  ["non-finite", Number.NaN],
] as const) {
  test(
    "mobile export detects " +
      label +
      " write count, closes, and never starts another chunk",
    async () => {
      const calls: string[] = [];
      const progress: number[] = [];
      const bridge: MobileExportBridge = {
        choose: async () => "content://qa/failure",
        open: async () => ({
          write: async () => {
            calls.push("write");
            return reported;
          },
          close: async () => {
            calls.push("close");
          },
        }),
      };
      await assert.rejects(
        saveMobileBlob(
          new Blob([new Uint8Array(CHUNK + 1)]),
          "night.wav",
          bridge,
          (n) => progress.push(n),
        ),
        /Исходная запись сохранена/,
      );
      assert.deepEqual(calls, ["write", "close"]);
      assert.deepEqual(progress, []);
    },
  );
}
for (const stage of ["choose", "open", "write", "close"] as const) {
  test(
    "mobile export propagates " +
      stage +
      " failure without retrying the handle",
    async () => {
      const calls: string[] = [];
      const fail = (step: typeof stage) => {
        calls.push(step);
        if (step === stage) throw new Error("QA_" + stage);
      };
      const bridge: MobileExportBridge = {
        choose: async () => {
          fail("choose");
          return "content://qa/failure";
        },
        open: async () => {
          fail("open");
          return {
            write: async (bytes) => {
              fail("write");
              return bytes.length;
            },
            close: async () => {
              fail("close");
            },
          };
        },
      };
      await assert.rejects(
        saveMobileBlob(new Blob(["QA"]), "night.wav", bridge),
        new RegExp("QA_" + stage),
      );
      assert.deepEqual(
        calls,
        stage === "choose"
          ? ["choose"]
          : stage === "open"
            ? ["choose", "open"]
            : ["choose", "open", "write", "close"],
      );
    },
  );
}
test("mobile export stops after a successful chunk followed by a short write", async () => {
  const progress: number[] = [];
  let writes = 0;
  let closed = 0;
  const bridge: MobileExportBridge = {
    choose: async () => "content://qa/chosen",
    open: async () => ({
      write: async (chunk) =>
        ++writes === 1 ? chunk.length : chunk.length - 1,
      close: async () => {
        closed += 1;
      },
    }),
  };
  await assert.rejects(
    saveMobileBlob(
      new Blob([new Uint8Array(CHUNK * 3)]),
      "night.wav",
      bridge,
      (n) => progress.push(n),
    ),
    /Исходная запись сохранена/,
  );
  assert.equal(writes, 2);
  assert.equal(closed, 1);
  assert.deepEqual(progress, [33]);
});

function renderedReport(
  fragment: string,
  verify: (body: HTMLElement, html: string, doc: Document) => void,
) {
  const source = new JSDOM(
    "<article id='qa-report'>" +
      fragment +
      "</article><p>OUTSIDE_PRIVATE_QA</p>",
  );
  try {
    const html = serializePrintReport(
      source.window.document.querySelector<HTMLElement>("#qa-report")!,
    );
    const output = new JSDOM(html);
    try {
      verify(output.window.document.body, html, output.window.document);
      assert.doesNotMatch(html, /OUTSIDE_PRIVATE_QA/);
    } finally {
      output.window.close();
    }
  } finally {
    source.window.close();
  }
}
const blockedElements = [
  ["script", "<script>PRIVATE_QA</script>"],
  ["style", "<style>/*PRIVATE_QA*/</style>"],
  ["image", "<img src='https://invalid.test/PRIVATE_QA'>"],
  [
    "iframe",
    "<iframe src='https://invalid.test/PRIVATE_QA'>PRIVATE_QA</iframe>",
  ],
  [
    "object",
    "<object data='https://invalid.test/PRIVATE_QA'>PRIVATE_QA</object>",
  ],
  ["embed", "<embed src='https://invalid.test/PRIVATE_QA'>"],
  ["video", "<video src='https://invalid.test/PRIVATE_QA'>PRIVATE_QA</video>"],
  ["audio", "<audio src='https://invalid.test/PRIVATE_QA'>PRIVATE_QA</audio>"],
  ["svg", "<svg><text>PRIVATE_QA</text></svg>"],
  ["link", "<link rel='stylesheet' href='https://invalid.test/PRIVATE_QA'>"],
  [
    "form",
    "<form action='https://invalid.test/PRIVATE_QA'><p>PRIVATE_QA</p></form>",
  ],
  ["input", "<input value='PRIVATE_QA'>"],
  ["button", "<button>PRIVATE_QA</button>"],
  ["meta", "<meta name='description' content='PRIVATE_QA'>"],
] as const;
for (const [label, fragment] of blockedElements) {
  test(
    "print report removes blocked " + label + " and its private payload",
    () => {
      renderedReport(
        "<p>KEEP_QA</p>" + fragment + "<p>AFTER_QA</p>",
        (body, html) => {
          assert.equal(body.textContent, "KEEP_QAAFTER_QA");
          assert.doesNotMatch(html, /PRIVATE_QA|invalid\.test/);
        },
      );
    },
  );
}
for (const [label, href] of [
  ["HTTPS", "https://invalid.test/private"],
  ["relative", "/private/recording.wav"],
  ["data", "data:text/html;base64,UVFfU0VDUkVU"],
  ["JavaScript", "javascript:void(0)"],
  ["file", "file:///private/QA"],
] as const) {
  test(
    "print report flattens " +
      label +
      " links into inert text without their URL",
    () => {
      renderedReport(
        "<p>Before<a href='" +
          href +
          "' target='_blank' rel='external'>Visible QA</a>After</p>",
        (body, html) => {
          assert.equal(body.querySelector("a"), null);
          assert.equal(body.textContent, "BeforeVisible QAAfter");
          assert.doesNotMatch(html, /href=|target=|rel=|invalid\.test/);
        },
      );
    },
  );
}
for (const [label, value] of [
  ["markup-like text", "<script>QA</script>"],
  ["attributes and quotes", 'QA "quotes" & <tag>'],
  ["entity-looking text", "&lt;img src=x&gt;"],
  ["Cyrillic and emoji", "Ночь 🌙 — не диагноз"],
  ["comparison symbols", "SpO₂ < 98% & > 92%"],
] as const) {
  test(
    "print report round-trips " +
      label +
      " without creating extra DOM elements",
    () => {
      const source = new JSDOM("<article><p></p></article>");
      try {
        source.window.document.querySelector("p")!.textContent = value;
        const output = new JSDOM(
          serializePrintReport(
            source.window.document.querySelector("article")!,
          ),
        );
        try {
          assert.equal(output.window.document.body.textContent, value);
          assert.equal(
            output.window.document.body.querySelectorAll("*").length,
            2,
          );
          assert.equal(
            output.window.document.body.querySelector("script,img,tag"),
            null,
          );
        } finally {
          output.window.close();
        }
      } finally {
        source.window.close();
      }
    },
  );
}
for (const [label, fragment, selector] of [
  [
    "headings and emphasized text",
    "<h1>A</h1><h2>B</h2><p><strong>C</strong><em>D</em></p>",
    "h1,h2,strong,em",
  ],
  [
    "ordered and unordered lists",
    "<ul><li>A</li></ul><ol><li>B</li></ol>",
    "ul,ol,li",
  ],
  ["definition list", "<dl><dt>A</dt><dd>B</dd></dl>", "dl,dt,dd"],
  [
    "table hierarchy",
    "<table><thead><tr><th>A</th></tr></thead><tbody><tr><td>B</td></tr></tbody></table>",
    "table,thead,tbody,tr,th,td",
  ],
  [
    "section and footer",
    "<section>A</section><footer>B</footer>",
    "section,footer",
  ],
] as const) {
  test(
    "print report preserves " + label + " structure and visible text",
    () => {
      renderedReport(fragment, (body) => {
        for (const tag of selector.split(","))
          assert.ok(body.querySelector(tag), tag);
        assert.match(body.textContent ?? "", /AB/);
      });
    },
  );
}
for (const [label, input, expected] of [
  ["minimum", "1", "1"],
  ["maximum", "100", "100"],
  ["zero", "0", null],
  ["negative", "-1", null],
  ["above maximum", "101", null],
  ["fractional", "2.5", null],
  ["non-numeric", "QA", null],
  ["non-finite", "Infinity", null],
] as const) {
  test("print report validates both table span attributes at " + label, () => {
    renderedReport(
      "<table><tr><th colspan='" +
        input +
        "' rowspan='" +
        input +
        "'>Title</th><td colspan='" +
        input +
        "' rowspan='" +
        input +
        "'>Value</td></tr></table>",
      (body) => {
        for (const cell of body.querySelectorAll("td, th")) {
          assert.equal(cell.getAttribute("colspan"), expected);
          assert.equal(cell.getAttribute("rowspan"), expected);
        }
      },
    );
  });
}
test("print report strips inline CSS, ARIA, event handlers, private data attributes and element IDs", () => {
  renderedReport(
    "<p id='private-id' aria-label='PRIVATE_QA' data-recording='PRIVATE_QA' onclick='void(0)' style='background-image:url(https://invalid.test/QA)'>Visible QA</p>",
    (body, html) => {
      assert.equal(body.querySelector("p")!.attributes.length, 0);
      assert.doesNotMatch(html, /PRIVATE_QA|private-id|invalid\.test|onclick/);
    },
  );
});
test("print report ignores comment nodes and unwraps unknown presentation elements", () => {
  renderedReport(
    "<!--PRIVATE_QA--><abbr title='PRIVATE_QA'>A</abbr><mark>B</mark><p>C</p>",
    (body, html) => {
      assert.equal(body.textContent, "ABC");
      assert.equal(body.querySelector("abbr,mark"), null);
      assert.doesNotMatch(html, /PRIVATE_QA/);
    },
  );
});
test("print report preserves Russian medical limitation statements and uses offline CSP", () => {
  const disclaimer =
    "Скрининг акустических пауз для обсуждения с врачом-сомнологом, не диагностика апноэ.";
  renderedReport(
    "<h2>Ритм дыхания</h2><p>" + disclaimer + "</p>",
    (body, html, doc) => {
      assert.ok(body.textContent?.includes(disclaimer));
      assert.equal(
        doc
          .querySelector("meta[http-equiv='Content-Security-Policy']")
          ?.getAttribute("content"),
        "default-src 'none'; style-src 'unsafe-inline'",
      );
      assert.equal(body.querySelectorAll("script,link,img,iframe").length, 0);
      assert.match(html, /<html lang="ru">/);
      assert.match(html, /@page\{size:A4/);
    },
  );
});
test("web print fallback never invokes native printer", async () => {
  assert.equal(await printLocalMobileReport("#missing-native-report"), false);
});

for (const [mime, expected] of [
  ["audio/wav", "wav"],
  ["audio/wave", "wav"],
  ["audio/x-wav;codec=pcm", "wav"],
  ["Audio/WAV", "wav"],
  ["audio/ogg;codecs=opus", "ogg"],
  ["audio/mp4;codecs=mp4a", "m4a"],
  ["audio/webm;codecs=opus", "webm"],
  ["audio/mpeg", "webm"],
  ["", "webm"],
] as const) {
  test(
    "recording filename derives safe ." +
      expected +
      " suffix for MIME " +
      JSON.stringify(mime),
    () => {
      const name = recordingAudioFileName({
        id: "qa-night",
        startedAt: timestamp,
        mimeType: mime,
      });
      assert.equal(name, "xrapa-net-2026-12-27-04-05-06-qa-night." + expected);
    },
  );
}
test("recording filename uses actual blob type instead of stale stored MIME", () => {
  assert.match(
    recordingAudioFileName(
      { id: "qa-night", startedAt: timestamp, mimeType: "audio/webm" },
      "audio/wav",
    ),
    /\.wav$/,
  );
});
for (const [label, id, expected] of [
  ["path traversal", "../a/b\\c", "abc"],
  ["control characters", "a\u0000b\nc", "abc"],
  ["extension injection", "qa.wav.exe", "qawavexe"],
  ["spaces and punctuation", "a $ b & c!", "abc"],
  ["Unicode only", "🌙ночь", "recording"],
  ["already safe", "Night_123-x", "Night_123-x"],
  ["overlength", "x".repeat(90), "x".repeat(36)],
] as const) {
  test("recording filename sanitizes " + label + " ID", () => {
    const name = recordingAudioFileName({
      id,
      startedAt: timestamp,
      mimeType: "audio/wav",
    });
    assert.equal(name, "xrapa-net-2026-12-27-04-05-06-" + expected + ".wav");
    assert.doesNotMatch(name, /[\\/\u0000-\u001f]/);
  });
}
for (const [label, invalid] of [
  ["NaN", NaN],
  ["positive infinity", Infinity],
  ["negative infinity", -Infinity],
  ["beyond Date range", Number.MAX_VALUE],
] as const) {
  test(
    "recording/report/backup filenames degrade safely for " +
      label +
      " timestamp",
    () => {
      assert.equal(
        recordingAudioFileName({
          id: "qa",
          startedAt: invalid,
          mimeType: "audio/wav",
        }),
        "xrapa-net-undated-unknown-time-qa.wav",
      );
      assert.match(
        nightReportFileName(invalid),
        /^xrapa-net-night-report-undated-[0-9]+-[0-9a-f-]{36}\.csv$/i,
      );
      assert.match(
        journalBackupFileName(invalid),
        /^xrapa-net-diary-undated-[0-9]+-[0-9a-f-]{36}\.json$/i,
      );
    },
  );
}
for (const [label, make, prefix, extension] of [
  ["CSV report", nightReportFileName, "xrapa-net-night-report", ".csv"],
  ["JSON backup", journalBackupFileName, "xrapa-net-diary", ".json"],
] as const) {
  test(
    label +
      " uses collision-free names with millisecond local date and no path segments",
    () => {
      const names = Array.from({ length: 12 }, () => make(timestamp));
      assert.equal(new Set(names).size, names.length);
      for (const name of names) {
        assert.ok(name.startsWith(prefix + "-2026-12-27-04-05-06-007-"));
        assert.ok(name.endsWith(extension));
        assert.doesNotMatch(name, /[\\/\u0000-\u001f]/);
      }
    },
  );
}

async function syntheticDb(run: () => Promise<void>) {
  const saved = ["indexedDB", "IDBKeyRange"].map(
    (key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const,
  );
  Object.defineProperty(globalThis, "indexedDB", {
    value: new IDBFactory(),
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, "IDBKeyRange", {
    value: IDBKeyRange,
    configurable: true,
    writable: true,
  });
  try {
    await run();
  } finally {
    for (const [key, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
}
function dbTest(name: string, run: () => Promise<void>) {
  test(name, async () => syntheticDb(run));
}

for (const [label, value, expected] of [
  ["threshold below minimum", 0.499, DEFAULT_SETTINGS.snoreThreshold],
  ["threshold minimum", 0.5, 0.5],
  ["threshold maximum", 0.95, 0.95],
  ["threshold above maximum", 0.951, DEFAULT_SETTINGS.snoreThreshold],
  ["threshold NaN", NaN, DEFAULT_SETTINGS.snoreThreshold],
  ["threshold infinity", Infinity, DEFAULT_SETTINGS.snoreThreshold],
] as const) {
  dbTest(
    "settings " + label + " is normalized on save and subsequent read",
    async () => {
      const saved = await saveSettings({ snoreThreshold: value });
      assert.equal(saved.snoreThreshold, expected);
      assert.deepEqual(await getSettings(), saved);
    },
  );
}
for (const [label, patch, expected] of [
  ["valid low bitrate", { bitrate: 16_000 }, { bitrate: 16_000 }],
  ["valid high bitrate", { bitrate: 32_000 }, { bitrate: 32_000 }],
  ["unsupported bitrate", { bitrate: 64_000 }, { bitrate: 20_000 }],
  [
    "foreign bedroom mode",
    { bedroomMode: "unsupported" },
    { bedroomMode: "solo" },
  ],
  ["non-boolean wake setting", { keepAwake: "false" }, { keepAwake: true }],
  ["non-string microphone ID", { deviceId: 123 }, { deviceId: "" }],
] as const) {
  dbTest(
    "settings migration normalizes " +
      label +
      " while retaining unrelated fields",
    async () => {
      await saveSettings({ profile: { name: "Synthetic profile" } });
      const data = await saveSettings(patch as AppSettingsPatch);
      for (const [field, value] of Object.entries(expected))
        assert.equal(data[field as keyof AppSettings], value);
      assert.equal(data.profile.name, "Synthetic profile");
      assert.deepEqual(await getSettings(), data);
    },
  );
}
for (const [label, field, value, expected] of [
  ["weight minimum", "weightKg", 1, 1],
  ["weight maximum", "weightKg", 500, 500],
  ["weight too low", "weightKg", 0.99, null],
  ["weight too high", "weightKg", 501, null],
  ["height minimum", "heightCm", 50, 50],
  ["height maximum", "heightCm", 250, 250],
  ["height too low", "heightCm", 49.9, null],
  ["height too high", "heightCm", 251, null],
] as const) {
  dbTest("settings profile validates " + label, async () => {
    const saved = await saveSettings({
      profile: { [field]: value, name: "QA" },
    });
    assert.equal(saved.profile[field], expected);
    assert.equal(saved.profile.name, "QA");
    assert.deepEqual(await getSettings(), saved);
  });
}
for (const [label, patch, expected] of [
  ["invalid clock hour", { time: "24:00" }, { time: "07:30" }],
  ["invalid clock minute", { bedtime: "23:60" }, { bedtime: "23:00" }],
  ["midnight", { time: "00:00" }, { time: "00:00" }],
  ["maximum clock", { time: "23:59" }, { time: "23:59" }],
  ["volume below minimum", { volume: -0.5 }, { volume: 0 }],
  ["volume above maximum", { volume: 3 }, { volume: 1 }],
  [
    "unsupported wake window",
    { wakeWindowMinutes: 25 },
    { wakeWindowMinutes: 20 },
  ],
  ["unsupported fade duration", { fadeSeconds: 999 }, { fadeSeconds: 30 }],
  [
    "duplicate and out-of-range repeat days",
    { repeatDays: [0, 2, 1, 2, -1, 7, 0.5] },
    { repeatDays: [1, 2, 0] },
  ],
  [
    "empty repeat days",
    { repeatDays: [] },
    { repeatDays: [1, 2, 3, 4, 5, 6, 0] },
  ],
] as const) {
  dbTest("settings alarm normalizes " + label, async () => {
    const saved = await saveSettings({
      alarm: patch as AppSettingsPatch["alarm"],
    });
    for (const [field, value] of Object.entries(expected))
      assert.deepEqual(saved.alarm[field as keyof AppSettings["alarm"]], value);
    assert.deepEqual(await getSettings(), saved);
  });
}
for (const [label, uri] of [
  ["external HTTPS", "https://invalid.test/audio.wav"],
  ["file URI", "file:///private/audio.wav"],
  ["malformed data URL", "data:audio/wav;base64,not base64"],
] as const) {
  dbTest("settings rejects custom alarm audio stored as " + label, async () => {
    const saved = await saveSettings({
      alarm: {
        sound: "custom",
        customAudioData: uri,
        customAudioName: "synthetic",
      },
    });
    assert.equal(saved.alarm.sound, DEFAULT_SETTINGS.alarm.sound);
    assert.equal(saved.alarm.customAudioData, undefined);
    assert.equal(saved.alarm.customAudioName, undefined);
  });
}
test("settings patch roundtrip retains only changed scalar, nested profile and alarm fields", () => {
  const baseline = structuredClone(DEFAULT_SETTINGS);
  const next = {
    ...baseline,
    bedroomMode: "partner" as const,
    profile: { ...baseline.profile, name: "QA" },
    alarm: { ...baseline.alarm, repeatDays: [1, 5] },
  };
  const expected = {
    bedroomMode: "partner",
    profile: { name: "QA" },
    alarm: { repeatDays: [1, 5] },
  };
  assert.deepEqual(settingsPatchBetween(baseline, next), expected);
  assert.deepEqual(
    applySettingsPatch(baseline, expected as AppSettingsPatch),
    next,
  );
  assert.deepEqual(baseline, DEFAULT_SETTINGS);
});
for (const [label, change] of [
  ["bitrate", { bitrate: 32_000 }],
  ["bedroom opt-in", { bedroomMode: "partner" }],
  ["microphone id", { deviceId: "synthetic-mic" }],
  ["wake switch", { keepAwake: false }],
  ["threshold", { snoreThreshold: 0.9 }],
] as const) {
  test(
    "settings reconciliation keeps latest local " +
      label +
      " edited during an unrelated save",
    () => {
      const baseline = structuredClone(DEFAULT_SETTINGS);
      const submitted = {
        ...baseline,
        alarm: { ...baseline.alarm, time: "06:00" },
      };
      const latest = applySettingsPatch(submitted, change as AppSettingsPatch);
      const stored = {
        ...submitted,
        profile: { ...submitted.profile, name: "Other-tab synthetic profile" },
      };
      const visible = reconcileSettingsAfterSave(
        stored,
        submitted,
        latest,
        false,
        baseline,
      );
      for (const [field, value] of Object.entries(change))
        assert.equal(visible[field as keyof AppSettings], value);
      assert.equal(visible.alarm.time, "06:00");
      assert.equal(visible.profile.name, "Other-tab synthetic profile");
    },
  );
}
dbTest(
  "settings concurrent independent profile and alarm saves merge without overwriting",
  async () => {
    await Promise.all([
      saveSettings({ profile: { name: "QA" } }),
      saveSettings({ alarm: { time: "06:00" } }),
      saveSettings({ bedroomMode: "partner" }),
    ]);
    const settings = await getSettings();
    assert.equal(settings.profile.name, "QA");
    assert.equal(settings.alarm.time, "06:00");
    assert.equal(settings.bedroomMode, "partner");
  },
);
test("startup settings matching revision bypasses a storage reread", async () => {
  const initial = { value: "QA" };
  assert.equal(
    await reconcileStartupSnapshot(
      initial,
      7,
      () => 7,
      async () => {
        throw new Error("Unexpected read");
      },
    ),
    initial,
  );
});

const recording = (id: string, startedAt = timestamp): Recording => ({
  id,
  startedAt,
  duration: 10,
  size: 0,
  mimeType: "audio/wav",
  status: "ready",
  samples: [],
});
dbTest(
  "local backup snapshot excludes raw recording bytes and returns metadata only",
  async () => {
    const row = recording("qa-audio-metadata");
    await createRecording(row);
    await savePart(
      row.id,
      0,
      new Blob(["SYNTHETIC_RAW_AUDIO_QA"], { type: "audio/wav" }),
    );
    const snapshot = await getLocalBackupSnapshot();
    assert.equal(snapshot.recordings.length, 1);
    assert.equal(snapshot.recordings[0].recording.size, 22);
    assert.doesNotMatch(
      JSON.stringify(snapshot),
      /SYNTHETIC_RAW_AUDIO_QA|application\/octet-stream/,
    );
    assert.deepEqual(Object.keys(snapshot).sort(), ["recordings", "settings"]);
    assert.equal((await exportRecording(row.id)).blob.size, 22);
  },
);
dbTest(
  "local backup preserves explicit diary content only with the matching recording",
  async () => {
    const first = recording("older-QA", timestamp - 1_000);
    const second = recording("newer-QA", timestamp);
    await createRecording(first);
    await createRecording(second);
    await saveJournal({
      recordingId: first.id,
      alcohol: false,
      caffeine: true,
      lateMeal: false,
      congestion: false,
      position: "side",
      rested: 4,
      note: "Synthetic diary only",
      updatedAt: timestamp,
    });
    const result = await getLocalBackupSnapshot();
    assert.deepEqual(
      result.recordings.map(({ recording: row, journal }) => [
        row.id,
        journal?.note ?? null,
      ]),
      [
        [second.id, null],
        [first.id, "Synthetic diary only"],
      ],
    );
  },
);
for (const [label, mode] of [
  ["opted in", "partner"],
  ["solo", "solo"],
  ["legacy", undefined],
] as const) {
  dbTest(
    "export and local backup omit partner voice vector for " +
      label +
      " recording",
    async () => {
      const row: Recording = {
        ...recording("qa-partner"),
        bedroomMode: mode,
        snoreEvents: [
          {
            id: "qa-event",
            startSecond: 1,
            endSecond: 2,
            model: "synthetic",
            score: 0.9,
            partnerEmbedding: Array.from({ length: 768 }, (_, i) =>
              i === 1 ? 1 : 0,
            ),
            speakerLabel: "user",
            speakerClusterId: 0,
          },
        ],
      };
      await createRecording(row);
      const stored = await getRecording(row.id);
      assert.equal(
        stored?.snoreEvents?.[0].partnerEmbedding !== undefined,
        mode === "partner",
      );
      const backup = await getLocalBackupSnapshot();
      const exported = await exportRecording(row.id);
      for (const data of [backup.recordings[0].recording, exported.recording]) {
        assert.equal(data.snoreEvents?.[0].id, "qa-event");
        assert.equal(data.snoreEvents?.[0].score, 0.9);
        assert.equal(data.snoreEvents?.[0].partnerEmbedding, undefined);
      }
    },
  );
}
dbTest(
  "local backup does not send synthetic information through fetch",
  async () => {
    const originalFetch = globalThis.fetch;
    let sent = 0;
    globalThis.fetch = async () => {
      sent += 1;
      throw new Error("Unexpected network access in local backup");
    };
    try {
      await saveSettings({ profile: { name: "Synthetic private QA" } });
      await createRecording(recording("qa-offline"));
      const snapshot = await getLocalBackupSnapshot();
      assert.equal(snapshot.settings.profile.name, "Synthetic private QA");
      assert.equal(snapshot.recordings[0].recording.id, "qa-offline");
      assert.equal(sent, 0);
    } finally {
      globalThis.fetch = originalFetch;
    }
  },
);
