import { test } from "node:test";
import assert from "node:assert/strict";
import {
  estimateNightAudioBytes,
  evaluateNightStorageBudget,
  suggestRetentionReview,
  STORAGE_VOLUME_RESERVE_BYTES,
  STORAGE_ORIGIN_RESERVE_BYTES,
  type NightRetentionRow,
} from "../src/lib/night-storage-budget";

const MiB = 1024 * 1024;
const enough = {
  volumeFreeBytes: 4_000 * MiB,
  originQuotaBytes: 3_000 * MiB,
  originUsedBytes: 100 * MiB,
};
const request = {
  ...enough,
  capture: "native" as const,
  encoding: "pcm16-mono16k" as const,
  targetSeconds: 8 * 3600,
  elapsedSeconds: 0,
  capturedBytes: 0,
  stagedBytes: 0,
};

for (const hours of [8, 12, 24]) {
  const duration = hours * 3600;
  test(`native PCM ${hours}h exact payload plus WAV headers`, () => {
    const result = estimateNightAudioBytes(duration, "pcm16-mono16k");
    assert.equal(result.payloadBytes, duration * 32_000);
    assert.equal(result.audioBytes, duration * 32_000 + (duration / 60) * 44);
    assert.equal(result.isEstimate, false);
  });
  for (const [codec, bitrate] of [
    ["opus-16kbps", 16_000],
    ["opus-24kbps", 24_000],
    ["aac-24kbps", 24_000],
  ] as const) {
    test(`${codec} ${hours}h planned storage includes conservative container margin`, () => {
      const result = estimateNightAudioBytes(duration, codec);
      assert.equal(result.payloadBytes, (duration * bitrate) / 8);
      assert.ok(result.audioBytes >= result.payloadBytes * 1.2);
      assert.ok(result.audioBytes < duration * 32_000);
      assert.equal(result.isEstimate, true);
    });
  }
}
for (const seconds of [-1, NaN, Infinity, 0.1, 86401]) {
  test(`invalid duration ${seconds} is never treated as zero-cost`, () => {
    assert.throws(
      () => estimateNightAudioBytes(seconds, "pcm16-mono16k"),
      RangeError,
    );
  });
}
test("zero seconds has zero audio bytes; partial minute accounts for a WAV header", () => {
  assert.equal(estimateNightAudioBytes(0, "pcm16-mono16k").audioBytes, 0);
  assert.equal(
    estimateNightAudioBytes(61, "pcm16-mono16k").audioBytes,
    61 * 32_000 + 88,
  );
});
test("native physical peak includes two copies, while IndexedDB only needs the import copy", () => {
  const native = evaluateNightStorageBudget(request);
  const web = evaluateNightStorageBudget({ ...request, capture: "browser" });
  assert.equal(native.level, "ok");
  assert.equal(web.level, "ok");
  assert.ok(
    native.requiredVolumeBytes - STORAGE_VOLUME_RESERVE_BYTES >
      (web.requiredVolumeBytes - STORAGE_VOLUME_RESERVE_BYTES) * 1.9,
  );
  assert.equal(native.requiredOriginBytes, web.requiredOriginBytes);
  assert.equal(native.maxAdditionalSeconds, request.targetSeconds);
});
test("enough space for compressed audio does not imply adequate PCM capacity", () => {
  const limited = {
    ...request,
    volumeFreeBytes: 400 * MiB,
    originQuotaBytes: 300 * MiB,
    originUsedBytes: 100 * MiB,
  };
  assert.equal(evaluateNightStorageBudget(limited).level, "warn");
  assert.equal(
    evaluateNightStorageBudget({ ...limited, encoding: "opus-16kbps" }).level,
    "ok",
  );
});
test("native physical free and origin quota are independent constraints", () => {
  const volumeLimited = evaluateNightStorageBudget({
    ...request,
    volumeFreeBytes: 200 * MiB,
  });
  const quotaLimited = evaluateNightStorageBudget({
    ...request,
    originQuotaBytes: 150 * MiB,
  });
  assert.equal(volumeLimited.level, "warn");
  assert.equal(quotaLimited.level, "warn");
  assert.ok(volumeLimited.maxAdditionalSeconds! < request.targetSeconds);
  assert.ok(quotaLimited.maxAdditionalSeconds! < request.targetSeconds);
});
for (const patch of [
  { volumeFreeBytes: null },
  { originQuotaBytes: null },
  { originUsedBytes: null },
  { volumeFreeBytes: NaN },
  { volumeFreeBytes: -1 },
]) {
  test(`unknown/invalid capacity ${Object.keys(patch)[0]} ${Object.values(patch)[0]} never promises enough space`, () => {
    const result = evaluateNightStorageBudget({ ...request, ...patch });
    assert.equal(result.level, "unknown");
    assert.equal(result.maxAdditionalSeconds, null);
  });
}
test("known low volume stops even if origin capacity is unknown", () => {
  assert.equal(
    evaluateNightStorageBudget({
      ...request,
      volumeFreeBytes: STORAGE_VOLUME_RESERVE_BYTES,
      originQuotaBytes: null,
    }).level,
    "stop",
  );
});
test("over-quota is zero available, not negative or unknown capacity", () => {
  assert.equal(
    evaluateNightStorageBudget({
      ...request,
      originQuotaBytes: MiB,
      originUsedBytes: 2 * MiB,
    }).level,
    "stop",
  );
});
test("stop during native capture reserves room for existing audio's import before another chunk", () => {
  const running = {
    ...request,
    elapsedSeconds: 3600,
    capturedBytes: 3600 * 32_000,
    volumeFreeBytes: STORAGE_VOLUME_RESERVE_BYTES + 110 * MiB,
  };
  const result = evaluateNightStorageBudget(running);
  assert.equal(result.level, "stop");
  assert.ok(result.minimumVolumeBytes > running.volumeFreeBytes);
  assert.equal(
    evaluateNightStorageBudget({
      ...running,
      stagedBytes: running.capturedBytes,
    }).level,
    "warn",
  );
});
test("existing origin stage reduces import requirement, never makes negative additional cost", () => {
  const running = {
    ...request,
    elapsedSeconds: 3600,
    capturedBytes: 3600 * 32_000,
  };
  const a = evaluateNightStorageBudget(running);
  const b = evaluateNightStorageBudget({
    ...running,
    stagedBytes: running.capturedBytes,
  });
  assert.ok(a.requiredVolumeBytes > b.requiredVolumeBytes);
  assert.ok(a.requiredOriginBytes > b.requiredOriginBytes);
  assert.throws(
    () =>
      evaluateNightStorageBudget({
        ...running,
        stagedBytes: running.capturedBytes + 1,
      }),
    RangeError,
  );
});
test("next-chunk exact thresholds allow recording but one byte under stops", () => {
  const base = evaluateNightStorageBudget(request);
  const at = evaluateNightStorageBudget({
    ...request,
    volumeFreeBytes: base.minimumVolumeBytes,
    originQuotaBytes: base.minimumOriginBytes,
    originUsedBytes: 0,
  });
  assert.equal(at.level, "warn");
  assert.equal(at.maxAdditionalSeconds, 60);
  assert.equal(
    evaluateNightStorageBudget({
      ...request,
      volumeFreeBytes: base.minimumVolumeBytes - 1,
    }).level,
    "stop",
  );
  assert.equal(
    evaluateNightStorageBudget({
      ...request,
      originQuotaBytes: base.minimumOriginBytes - 1,
      originUsedBytes: 0,
    }).level,
    "stop",
  );
  assert.ok(base.minimumOriginBytes > STORAGE_ORIGIN_RESERVE_BYTES);
});
test("target reached requests normal completion, not a storage error, when reserve is sufficient", () => {
  assert.equal(
    evaluateNightStorageBudget({
      ...request,
      elapsedSeconds: request.targetSeconds,
      capturedBytes: 100,
    }).level,
    "complete",
  );
});
test("browser does not double count its already stored audio", () => {
  const browser = evaluateNightStorageBudget({
    ...request,
    capture: "browser",
    capturedBytes: 700 * MiB,
    elapsedSeconds: 3600,
  });
  const noCaptureBytes = evaluateNightStorageBudget({
    ...request,
    capture: "browser",
    elapsedSeconds: 3600,
  });
  assert.equal(browser.requiredVolumeBytes, noCaptureBytes.requiredVolumeBytes);
  assert.equal(browser.requiredOriginBytes, noCaptureBytes.requiredOriginBytes);
});

const now = 1_800_000_000_000;
const digest = "a".repeat(64);
const metadataDigest = "b".repeat(64);
const archive = {
  audioSha256: digest,
  metadataSha256: metadataDigest,
  audioBytes: 1000,
  verifiedExternalArchive: true,
};
function row(
  id: string,
  days: number,
  patch: Partial<NightRetentionRow> = {},
): NightRetentionRow {
  return {
    id,
    endedAt: now - days * 86400_000,
    status: "ready",
    audioBytes: 1000,
    pinned: false,
    recovered: false,
    recoveryPending: false,
    active: false,
    unexportedMlData: false,
    linkedAcousticProfile: false,
    audioSha256: digest,
    metadataSha256: metadataDigest,
    archive,
    ...patch,
  };
}
const retention = {
  enabled: true,
  now,
  minAgeDays: 7,
  keepRecent: 1,
  targetBytes: 2_000,
};
test("default retention never suggests deleting user's recordings", () => {
  assert.deepEqual(
    suggestRetentionReview([row("old", 50)], { ...retention, enabled: false })
      .candidateIds,
    [],
  );
});
test("explicit review recommends oldest verified backed-up audio only, retaining recent night and exact target", () => {
  const nights = [
    row("new", 1),
    row("old-2", 20),
    row("old-1", 30),
    row("old-3", 10),
  ];
  const before = structuredClone(nights);
  const plan = suggestRetentionReview(nights, retention);
  assert.deepEqual(plan.candidateIds, ["old-1", "old-2"]);
  assert.equal(plan.potentialAudioBytes, 2000);
  assert.deepEqual(nights, before);
});
for (const [name, patch] of [
  ["active", { active: true }],
  ["recording", { status: "recording" }],
  ["recovered", { recovered: true }],
  ["interrupted", { status: "interrupted" }],
  ["pending", { recoveryPending: true }],
  ["pinned", { pinned: true }],
  ["missing pin status", { pinned: undefined }],
  ["unexported ML", { unexportedMlData: true }],
  ["unknown ML", { unexportedMlData: undefined }],
  ["profile source", { linkedAcousticProfile: true }],
  ["missing archive", { archive: undefined }],
  [
    "unverified external archive",
    { archive: { ...archive, verifiedExternalArchive: false } },
  ],
  ["changed audio digest", { audioSha256: "c".repeat(64) }],
  ["changed metadata digest", { metadataSha256: "d".repeat(64) }],
  ["changed audio bytes", { audioBytes: 999 }],
  ["invalid time", { endedAt: NaN }],
  ["zero audio", { audioBytes: 0 }],
] as const) {
  test(`retention protects ${name}`, () => {
    assert.deepEqual(
      suggestRetentionReview(
        [row("recent", 1), row("protected", 50, patch)],
        retention,
      ).candidateIds,
      [],
    );
  });
}
test("duplicate identities cannot enter retention plan, even with conflicting metadata", () => {
  assert.deepEqual(
    suggestRetentionReview(
      [row("recent", 1), row("same", 50), row("same", 30, { pinned: true })],
      retention,
    ).candidateIds,
    [],
  );
});
test("the last recent night stays even with verified archive and zero keep count", () => {
  assert.throws(
    () =>
      suggestRetentionReview([row("last", 50)], {
        ...retention,
        keepRecent: 0,
      }),
    RangeError,
  );
});

test("unknown codec names, including inherited object keys, are rejected", () => {
  for (const codec of ["wav", "__proto__", "constructor"]) {
    assert.throws(
      () => estimateNightAudioBytes(60, codec as "opus-16kbps"),
      RangeError,
    );
  }
});

test("space estimate is monotone over more elapsed capture bytes at identical remaining time", () => {
  let previous = Infinity;
  for (const capturedBytes of [
    0, 1000, 1_000_000, 10_000_000, 50_000_000, 100_000_000,
  ]) {
    const result = evaluateNightStorageBudget({
      ...request,
      elapsedSeconds: 3600,
      volumeFreeBytes: 250 * MiB,
      capturedBytes,
    });
    assert.ok(result.maxAdditionalSeconds! <= previous);
    previous = result.maxAdditionalSeconds!;
  }
});
