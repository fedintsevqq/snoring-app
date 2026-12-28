import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createVoiceSession,
  localVoiceOptions,
  questionSpeechText,
  tryAcquireAudioLease,
  type SpeechPort,
  type VoiceDescriptor,
} from "../src/lib/vox-check-in-voice";

const ru: VoiceDescriptor = {
  id: "ru-local",
  name: "Local RU",
  lang: "ru-RU",
  localService: true,
};
const en: VoiceDescriptor = {
  id: "en-local",
  name: "Local EN",
  lang: "en-GB",
  localService: true,
};
const remote: VoiceDescriptor = {
  id: "remote",
  name: "Cloud",
  lang: "ru-RU",
  localService: false,
};

function fixture() {
  let voices = [ru, en, remote];
  let allowed = true;
  let releases = 0;
  let cancels = 0;
  let speaking = false;
  const spoken: string[] = [];
  let ended: ((failed: boolean) => void) | undefined;
  const port: SpeechPort = {
    voices: () => voices,
    isQuiescent: () => !speaking,
    speak: (text, voiceId, language, done) => {
      speaking = true;
      spoken.push([text, voiceId, language].join("|"));
      ended = done;
      return () => {
        cancels += 1;
        speaking = false;
      };
    },
  };
  const states: string[] = [];
  const session = createVoiceSession({
    port,
    acquire: async () => () => {
      releases += 1;
    },
    isAllowed: async () => allowed,
    onState: (state) => states.push(state),
  });
  return {
    session,
    spoken,
    states,
    end: (failed = false) => {
      speaking = false;
      ended?.(failed);
    },
    removeVoice: () => {
      voices = [en];
    },
    deny: () => {
      allowed = false;
    },
    get releases() {
      return releases;
    },
    get cancels() {
      return cancels;
    },
  };
}

test("only explicitly local voices and requested locale are offered; do not infer gender", () => {
  assert.deepEqual(
    localVoiceOptions(
      [
        ru,
        en,
        remote,
        { ...ru },
        { ...ru, id: "unknown", localService: undefined },
      ],
      "ru",
    ),
    [ru],
  );
  assert.deepEqual(localVoiceOptions([ru, en, remote], "en"), [en]);
  assert.deepEqual(localVoiceOptions([], "ru"), []);
});
test("existing bounded prompt supports both languages and rejects unknown question", () => {
  assert.equal(questionSpeechText("rested", "ru").includes("отдохнули"), true);
  assert.equal(questionSpeechText("rested", "en").includes("rested"), true);
  assert.equal(questionSpeechText("bad", "ru"), "");
});
test("no speech until explicit start; selected local voice, exactly one utterance and release", async () => {
  const x = fixture();
  assert.deepEqual(x.spoken, []);
  await x.session.start("How rested?", "en-local", "en");
  assert.deepEqual(x.spoken, ["How rested?|en-local|en"]);
  assert.equal(x.states.at(-1), "speaking");
  x.end();
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(x.releases, 1);
  assert.equal(x.cancels, 0);
  assert.equal(x.states.at(-1), "idle");
});
test("remote voice, absent voice, invalid text never starts or falls back", async () => {
  const x = fixture();
  for (const [voice, text] of [
    ["remote", "hello"],
    ["missing", "hello"],
    ["ru-local", ""],
    ["ru-local", "x".repeat(501)],
  ])
    await x.session.start(text, voice, "ru");
  assert.deepEqual(x.spoken, []);
});
test("blocked ownership never speaks, releases acquired lease", async () => {
  const x = fixture();
  x.deny();
  await x.session.start("question", "ru-local", "ru");
  assert.equal(x.states.at(-1), "blocked");
  assert.deepEqual(x.spoken, []);
  assert.equal(x.releases, 1);
});
test("cancel while checking invalidates late asynchronous permission result", async () => {
  let resolve!: (ok: boolean) => void;
  let releases = 0;
  let spoken = 0;
  const s = createVoiceSession({
    port: {
      voices: () => [ru],
      speak: () => {
        spoken += 1;
        return () => {};
      },
    },
    acquire: async () => () => {
      releases += 1;
    },
    isAllowed: () =>
      new Promise((r) => {
        resolve = r;
      }),
    onState: () => {},
  });
  const pending = s.start("question", "ru-local", "ru");
  await new Promise<void>((resolve) => setImmediate(resolve));
  s.stop();
  resolve(true);
  await pending;
  assert.equal(spoken, 0);
  assert.equal(releases, 1);
});
test("voice disappears during preflight: fail closed", async () => {
  const x = fixture();
  x.removeVoice();
  await x.session.start("question", "ru-local", "ru");
  assert.deepEqual(x.spoken, []);
});
test("explicit stop and stale end callback release once; no auto-next", async () => {
  const x = fixture();
  await x.session.start("question", "ru-local", "ru");
  await x.session.stop();
  x.end();
  assert.equal(x.cancels, 1);
  assert.equal(x.releases, 1);
  assert.equal(x.spoken.length, 1);
  assert.equal(x.states.at(-1), "idle");
});
test("provider failure releases ownership and displays failure", async () => {
  const x = fixture();
  await x.session.start("question", "ru-local", "ru");
  x.end(true);
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(x.releases, 1);
  assert.equal(x.states.at(-1), "failed");
});
test("exclusive browser audio lock holds until release and contended lock fails closed", async () => {
  let held = false;
  const lock = {
    request: async (
      _name: string,
      _options: { ifAvailable: true },
      callback: (lock: unknown) => Promise<void>,
    ) => {
      if (held) {
        await callback(null);
        return;
      }
      held = true;
      await callback({ name: "lock" });
      held = false;
    },
  };
  const release = await tryAcquireAudioLease(lock);
  assert.ok(release);
  assert.equal(await tryAcquireAudioLease(lock), null);
  await release();
  const second = await tryAcquireAudioLease(lock);
  assert.ok(second);
  second();
  assert.equal(await tryAcquireAudioLease(undefined), null);
});
test("unsupported lock API cannot start voice but preserves normal capture fallback", async () => {
  const unsupported = {
    request: async () => {
      throw new DOMException("Web Locks unavailable", "NotSupportedError");
    },
  };
  assert.equal(await tryAcquireAudioLease(unsupported), null);
  const { acquireCaptureAudioLease } =
    await import("../src/lib/vox-check-in-voice");
  const release = await acquireCaptureAudioLease(unsupported);
  assert.ok(release);
  await release();
  assert.equal(
    await acquireCaptureAudioLease({
      request: async () => {
        throw new Error("unknown");
      },
    }),
    null,
  );
});
test("all eleven existing RU labels match canonical questions; EN prompts are nonempty", async () => {
  const { CHECK_IN_QUESTIONS } = await import("../src/lib/morning-check-in");
  for (const q of CHECK_IN_QUESTIONS) {
    assert.equal(questionSpeechText(q.key, "ru"), q.label);
    assert.ok(questionSpeechText(q.key, "en").length > 0);
  }
});
test("local voice revoked during ownership preflight cannot fall back to another voice", async () => {
  let voices = [ru];
  let spoken = 0;
  let released = 0;
  const s = createVoiceSession({
    port: {
      voices: () => voices,
      speak: () => {
        spoken += 1;
        return () => {};
      },
    },
    acquire: async () => () => {
      released += 1;
    },
    isAllowed: async () => {
      voices = [en, remote];
      return true;
    },
    onState: () => {},
  });
  await s.start("question", "ru-local", "ru");
  assert.equal(spoken, 0);
  assert.equal(released, 1);
});
test("page integration preflights current snapshot and capture ownership, keeps native mobile text-only", async () => {
  const { readFileSync } = await import("node:fs");
  const page = readFileSync(
    new URL("../src/app/page.tsx", import.meta.url),
    "utf8",
  );
  const start = page.slice(
    page.indexOf("const startRecording ="),
    page.indexOf("const releaseAwake ="),
  );
  const microphone = page.slice(
    page.indexOf("const startTest ="),
    page.indexOf(
      "if (!navigator.mediaDevices?.getUserMedia)",
      page.indexOf("const startTest ="),
    ),
  );
  assert.ok(
    start.indexOf("await cancelVoxSpeech()") <
      start.indexOf("await acquireCaptureAudioLease()"),
  );
  assert.ok(
    start.indexOf("await acquireCaptureAudioLease()") <
      start.indexOf("captureAudioLeaseRef.current = release"),
  );
  assert.ok(
    microphone.indexOf("await cancelVoxSpeech()") <
      microphone.indexOf("await acquireCaptureAudioLease()"),
  );
  assert.match(page, /voiceAllowed=\{!nativeMobile && !microphoneTestActive\}/);
  assert.match(page, /snapshot\.known &&\s*!snapshot\.busy/);
  const speech = readFileSync(
    new URL("../src/lib/vox-check-in-voice.ts", import.meta.url),
    "utf8",
  );
  assert.doesNotMatch(
    speech,
    /getUserMedia|SpeechRecognition|MediaRecorder|\bfetch\(|localStorage|indexedDB/,
  );
});
test("cancellation failure retains audio lease until actual provider terminal", async () => {
  let held = false;
  let speaking = false;
  let terminal: ((failed: boolean) => void) | undefined;
  const lock = {
    request: async (
      _name: string,
      _options: { ifAvailable: true },
      cb: (lock: unknown) => Promise<void>,
    ) => {
      if (held) {
        await cb(null);
        return;
      }
      held = true;
      try {
        await cb({});
      } finally {
        held = false;
      }
    },
  };
  const states: string[] = [];
  const session = createVoiceSession({
    port: {
      voices: () => [ru],
      speak: (_text, _id, _lang, done) => {
        speaking = true;
        terminal = done;
        return () => {
          throw new Error("cancel failed");
        };
      },
    },
    acquire: () => tryAcquireAudioLease(lock),
    isAllowed: async () => true,
    onState: (s) => states.push(s),
  });
  await session.start("question", "ru-local", "ru");
  await session.stop();
  assert.equal(speaking, true);
  assert.equal(await tryAcquireAudioLease(lock), null);
  assert.notEqual(states.at(-1), "idle");
  speaking = false;
  terminal?.(false);
  await new Promise<void>((resolve) => setImmediate(resolve));
  const release = await tryAcquireAudioLease(lock);
  assert.ok(release);
  await release();
});
test("cancelled permission request retains lock until late tracks are stopped", async () => {
  const { createPendingCaptureGuard } =
    await import("../src/lib/vox-check-in-voice");
  let held = false;
  let lateLive = true;
  let acceptCount = 0;
  let resolve!: (stream: { stop: () => void }) => void;
  const lock = {
    request: async (
      _name: string,
      _options: { ifAvailable: true },
      cb: (lock: unknown) => Promise<void>,
    ) => {
      if (held) {
        await cb(null);
        return;
      }
      held = true;
      try {
        await cb({});
      } finally {
        held = false;
      }
    },
  };
  const lease = await tryAcquireAudioLease(lock);
  assert.ok(lease);
  const g = createPendingCaptureGuard();
  g.adopt(lease);
  const pending = g.request(
    () =>
      new Promise<{ stop: () => void }>((r) => {
        resolve = r;
      }),
    (stream: { stop: () => void }) => {
      stream.stop();
      return !lateLive;
    },
    () => {
      acceptCount += 1;
    },
  );
  g.cancel();
  assert.equal(g.isPending(), true);
  assert.equal(await tryAcquireAudioLease(lock), null);
  resolve({
    stop: () => {
      lateLive = false;
    },
  });
  assert.equal(await pending, null);
  assert.equal(lateLive, false);
  assert.equal(acceptCount, 0);
  const next = await tryAcquireAudioLease(lock);
  assert.ok(next);
  await next();
});
test("cancel then rejected permission releases once; late stop failure retains unknown ownership", async () => {
  const { createPendingCaptureGuard } =
    await import("../src/lib/vox-check-in-voice");
  let released = 0;
  let reject!: (error: Error) => void;
  const g = createPendingCaptureGuard();
  g.adopt(() => {
    released += 1;
  });
  const pending = g.request(
    () =>
      new Promise<unknown>((_, r) => {
        reject = r;
      }),
    () => true,
    () => {},
  );
  g.cancel();
  assert.equal(released, 0);
  reject(new Error("denied"));
  await assert.rejects(pending, /denied/);
  assert.equal(released, 1);
  const bad = createPendingCaptureGuard();
  bad.adopt(() => {
    released += 1;
  });
  let resolve!: (stream: unknown) => void;
  const x = bad.request(
    () =>
      new Promise((r) => {
        resolve = r;
      }),
    () => false,
    () => {},
  );
  bad.cancel();
  resolve({});
  await x;
  bad.cancel();
  assert.equal(bad.isPending(), true);
  assert.equal(released, 1);
});
test("detached UI cannot discard a cancellation owner with unresolved audio", async () => {
  const { registerVoxSpeechCancellation, cancelVoxSpeech } =
    await import("../src/lib/vox-check-in-voice");
  let stopped = false;
  const unregister = registerVoxSpeechCancellation(async () => stopped);
  unregister();
  assert.equal(await cancelVoxSpeech(), false);
  stopped = true;
  assert.equal(await cancelVoxSpeech(), true);
  assert.equal(await cancelVoxSpeech(), true);
});
test("successful cancel call alone is not terminal; late provider quiescence permits capture", async () => {
  let speaking = true;
  let released = 0;
  let cancelled = 0;
  const states: string[] = [];
  const s = createVoiceSession({
    port: {
      voices: () => [ru],
      isQuiescent: () => !speaking,
      speak: () => () => {
        cancelled += 1;
      },
    },
    acquire: async () => () => {
      released += 1;
    },
    isAllowed: async () => true,
    onState: (state) => states.push(state),
  });
  await s.start("question", "ru-local", "ru");
  assert.equal(await s.stop(), false);
  assert.equal(cancelled, 1);
  assert.equal(released, 0);
  assert.equal(states.at(-1), "stopping");
  speaking = false;
  assert.equal(await s.stop(), true);
  assert.equal(released, 1);
  assert.equal(states.at(-1), "idle");
});

test("inactive spontaneous stop/error cannot release capture ownership while tracks remain live", async () => {
  const { stopVoxRecordingCapture, releaseVoxCaptureLeaseIfEnded } =
    await import("../src/lib/vox-capture-terminal");
  let held = false;
  let speaks = 0;
  const lock = {
    request: async (
      _name: string,
      _options: { ifAvailable: true },
      cb: (value: unknown) => Promise<void>,
    ) => {
      if (held) {
        await cb(null);
        return;
      }
      held = true;
      try {
        await cb({});
      } finally {
        held = false;
      }
    },
  };
  const voice = createVoiceSession({
    port: {
      voices: () => [ru],
      speak: () => {
        speaks++;
        return () => {};
      },
    },
    acquire: () => tryAcquireAudioLease(lock),
    isAllowed: async () => true,
    onState: () => {},
  });
  for (const event of ["stop", "error"] as const) {
    const lease = await tryAcquireAudioLease(lock);
    assert.ok(lease);
    const track = {
      readyState: "live",
      stop() {
        this.readyState = "ended";
      },
    };
    const stream = { getTracks: () => [track] };
    const recorder = {
      state: "recording",
      stop() {
        assert.fail("inactive recorder must not be stopped again");
      },
      onstop: () => stopVoxRecordingCapture(recorder, stream),
      onerror: () => stopVoxRecordingCapture(recorder, stream),
      emit(kind: "stop" | "error") {
        // Browser may become inactive without stopping MediaStreamTrack.
        this.state = "inactive";
        return kind === "stop" ? this.onstop() : this.onerror();
      },
    };
    assert.equal(await releaseVoxCaptureLeaseIfEnded(stream, lease), false);
    await voice.start("question", "ru-local", "ru");
    assert.equal(speaks, 0, event);
    assert.equal(recorder.emit(event), true, event);
    assert.equal(track.readyState, "ended");
    assert.equal(await releaseVoxCaptureLeaseIfEnded(stream, lease), true);
  }
  const next = await tryAcquireAudioLease(lock);
  assert.ok(next);
  await next();
});

test("failed recorder stop still closes every track; unknown/throw or live track never releases", async () => {
  const { stopVoxRecordingCapture, releaseVoxCaptureLeaseIfEnded } =
    await import("../src/lib/vox-capture-terminal");
  let released = 0;
  const release = () => {
    released++;
  };
  const other = {
    readyState: "live",
    stop() {
      this.readyState = "ended";
    },
  };
  const broken = {
    readyState: "live",
    stop() {
      throw new Error("track failure");
    },
  };
  const stream = { getTracks: () => [broken, other] };
  const active = {
    state: "recording",
    stop() {
      throw new Error("recorder failure");
    },
  };
  assert.equal(stopVoxRecordingCapture(active, stream), false);
  assert.equal(other.readyState, "ended");
  assert.equal(await releaseVoxCaptureLeaseIfEnded(stream, release), false);
  const unknown = {
    getTracks() {
      throw new Error("unknown stream state");
    },
  };
  assert.equal(stopVoxRecordingCapture(null, unknown), false);
  assert.equal(await releaseVoxCaptureLeaseIfEnded(unknown, release), false);
  const doesNotStop = { getTracks: () => [{ readyState: "live", stop() {} }] };
  assert.equal(stopVoxRecordingCapture(null, doesNotStop), false);
  assert.equal(
    await releaseVoxCaptureLeaseIfEnded(doesNotStop, release),
    false,
  );
  assert.equal(released, 0);
});

test("page routes spontaneous terminal, error, manual inactive stop, and all capture releases through fail-closed guards", async () => {
  const { readFileSync } = await import("node:fs");
  const page = readFileSync(
    new URL("../src/app/page.tsx", import.meta.url),
    "utf8",
  );
  const error = page.slice(
    page.indexOf("recorder.onerror ="),
    page.indexOf("recorder.onstop ="),
  );
  assert.match(error, /finishCaptureTerminal\(recorder\)/);
  const terminal = page.slice(
    page.indexOf("recorder.onstop ="),
    page.indexOf("await snoreStopRef.current"),
  );
  assert.match(terminal, /finishCaptureTerminal\(recorder\)/);
  const manual = page.slice(
    page.indexOf("const stopRecording = useCallback"),
    page.indexOf("stopRecordingRef.current = stopRecording"),
  );
  assert.match(manual, /finishCaptureTerminal\(recorderRef.current\)/);
  assert.doesNotMatch(manual, /state === "inactive"\) return/);
  const gate = page.slice(
    page.indexOf("const releaseCaptureWhenEnded"),
    page.indexOf("const audioContextRef"),
  );
  assert.match(
    gate,
    /releaseVoxCaptureLeaseIfEnded\(streamRef.current, release\)/,
  );
  assert.match(gate, /captureUnsafeRef.current = true/);
  assert.match(gate, /captureStartingRef.current/);
  assert.match(page, /if \(mode === "idle"\) releaseCaptureWhenEnded\(\)/);
  assert.match(page, /if \(!started[^]*?releaseCaptureWhenEnded\(\)/);
});

test("manual recording stop attempts recorder once and rejects newly observed or unknown tracks", async () => {
  const { stopVoxRecordingCapture, releaseVoxCaptureLeaseIfEnded } =
    await import("../src/lib/vox-capture-terminal");
  let stops = 0;
  const recorder = {
    state: "recording",
    stop() {
      stops++;
      this.state = "inactive";
    },
  };
  const track = {
    readyState: "live",
    stop() {
      this.readyState = "ended";
    },
  };
  const stream = { getTracks: () => [track] };
  assert.equal(stopVoxRecordingCapture(recorder, stream), true);
  assert.equal(stopVoxRecordingCapture(recorder, stream), true);
  assert.equal(stops, 1);
  let reads = 0;
  const moving = {
    getTracks: () =>
      ++reads === 1 ? [track] : [{ readyState: "live", stop() {} }],
  };
  assert.equal(stopVoxRecordingCapture(null, moving), false);
  assert.equal(
    await releaseVoxCaptureLeaseIfEnded(moving, () =>
      assert.fail("unresolved capture released"),
    ),
    false,
  );
  assert.equal(
    await releaseVoxCaptureLeaseIfEnded(stream, () => {
      throw new Error("lock failure");
    }),
    false,
  );
});

test("recording event clock preserves permission, recorder-start and interrupted timestamps", async () => {
  const { readFileSync } = await import("node:fs");
  const page = readFileSync(
    new URL("../src/app/page.tsx", import.meta.url),
    "utf8",
  );
  assert.match(page, /wallTime: \(\) => Date\.now\(\)/);
  assert.match(page, /monotonicTime: \(\) => performance\.now\(\)/);
  const impl = page.slice(
    page.indexOf("const startRecordingImpl ="),
    page.indexOf("const startRecording ="),
  );
  assert.match(
    impl,
    /await requestMicrophoneStream[\s\S]+const startedAt = eventClock\.wallTime\(\)/,
  );
  assert.match(
    impl,
    /startAtRef\.current = eventClock\.monotonicTime\(\);\s+meta\.startedAt = eventClock\.wallTime\(\);\s+audioClockDiscontinuousRef\.current = false;\s+recorder\.start/,
  );
  assert.match(
    impl,
    /status: "interrupted",\s+endedAt: eventClock\.wallTime\(\)/,
  );
  assert.equal(
    (page.match(/startRecordingImpl\(recordingEventClock\)/g) ?? []).length,
    2,
  );
});
