import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { after, test } from "node:test";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveCopyPlatform } from "../src/lib/platform-copy";
import {
  buildSupportCapsule,
  supportCapsuleBlob,
  SUPPORT_CAPSULE_FILE_NAME,
  SUPPORT_CAPSULE_MAX_BYTES,
} from "../src/lib/support-capsule";

const revision = "2da92fb4fe4c2fc4bc26633a47fb1838971f54de";
const eventFixtureDir = mkdtempSync(join(tmpdir(), "snorvox-support-fixture-"));
after(() => rmSync(eventFixtureDir, { recursive: true, force: true }));
const publicEvent = {
  repository: { full_name: "fedintsevqq/snoring-app", private: false },
  unrelated: { actor: "PATIENT-CANARY", token: "TOKEN-CANARY" },
};
function eventFixture(name: string, value: string | Buffer) {
  const path = join(eventFixtureDir, name);
  writeFileSync(path, value);
  return path;
}
const officialEnv = {
  GITHUB_ACTIONS: "true",
  GITHUB_REPOSITORY: "fedintsevqq/snoring-app",
  GITHUB_SERVER_URL: "https://github.com",
  GITHUB_EVENT_NAME: "push",
  GITHUB_SHA: revision,
  GITHUB_EVENT_PATH: eventFixture("public.json", JSON.stringify(publicEvent)),
};
const canaries: unknown[] = [
  undefined,
  null,
  false,
  NaN,
  1,
  0,
  1000000000,
  {},
  [],
  ["0.1.0"],
  "",
  " 0.1.0",
  "0.1.0\n",
  "0.1.0\0",
  "0.1.0-PRIVATE",
  "0.1.0+build",
  "01.1.0",
  "9999999999.1.0",
  "1.2",
  "1.2.3.4",
  "C:\\Users\\alice\\notes.txt",
  "/Users/alice/health.json",
  "Bearer secret_token",
  "session=1700000000",
  "name=PATIENT Jane",
  "192.168.0.15",
  "2026-12-28T12:34:56Z",
  "a".repeat(10_000),
  Symbol("secret"),
  new String("0.1.0"),
  Object.create({
    toString: () => {
      throw new Error("must not coerce");
    },
  }),
  new Proxy(
    {},
    {
      get: () => {
        throw new Error("must not read getters");
      },
      ownKeys: () => {
        throw new Error("must not enumerate");
      },
    },
  ),
];

for (const [index, value] of canaries.entries()) {
  test(`invalid input fixture ${index + 1} cannot leak or coerce`, () => {
    const result = JSON.parse(
      buildSupportCapsule(value, value, value, value, value, value),
    );
    assert.deepEqual(result, {
      schemaVersion: 1,
      appVersion: "unknown",
      buildRevision: "unknown",
      platform: "unknown",
      models: {
        astV62: "unknown",
        yamnetHead: "unknown",
        rhythmV72: "unknown",
      },
    });
  });
}

test("strict revision and platform, canonical model flags; output deterministic UTF-8", async () => {
  const expected = {
    schemaVersion: 1,
    appVersion: "0.1.0",
    buildRevision: revision,
    platform: "macos",
    models: {
      astV62: "bundled",
      yamnetHead: "not-bundled",
      rhythmV72: "unknown",
    },
  };
  const preview = buildSupportCapsule(
    "0.1.0",
    revision,
    "macos",
    "1",
    "0",
    undefined,
  );
  assert.deepEqual(JSON.parse(preview), expected);
  assert.equal(
    preview,
    buildSupportCapsule("0.1.0", revision, "macos", "1", "0", undefined),
  );
  assert.equal(SUPPORT_CAPSULE_FILE_NAME, "snorvox-support.json");
  const blob = supportCapsuleBlob(preview);
  assert.equal(blob.type, "application/json;charset=utf-8");
  assert.ok(blob.size <= SUPPORT_CAPSULE_MAX_BYTES);
  assert.deepEqual(
    Buffer.from(await blob.arrayBuffer()),
    Buffer.from(preview, "utf8"),
  );
  assert.equal(
    createHash("sha256").update(preview).digest("hex"),
    createHash("sha256")
      .update(Buffer.from(await blob.arrayBuffer()))
      .digest("hex"),
  );
  const bad = JSON.parse(
    buildSupportCapsule("0.1.0", revision.toUpperCase(), "MacOS", 1, 0, "true"),
  );
  assert.equal(bad.buildRevision, "unknown");
  assert.equal(bad.platform, "unknown");
  assert.deepEqual(bad.models, {
    astV62: "unknown",
    yamnetHead: "unknown",
    rhythmV72: "unknown",
  });
});

for (const [nativeApp, nativeMobile, platform, userAgent, expected] of [
  [false, false, "iPhone", "iPhone", "web"],
  [false, false, "Linux", "Android", "web"],
  [true, true, "iPhone", "iPhone", "ios"],
  [true, true, "Linux", "Android", "android"],
  [true, false, "MacIntel", "private", "macos"],
  [true, false, "Win32", "private", "windows"],
  [true, false, "Linux", "private", "linux"],
  [true, false, "other", "private", "unknown"],
] as const) {
  test(`coarse platform ${platform} ${expected} does not expose UA`, () => {
    const coarse = resolveCopyPlatform({
      nativeApp,
      nativeMobile,
      platform,
      userAgent,
    });
    const preview = buildSupportCapsule(
      "0.1.0",
      revision,
      coarse,
      "0",
      "1",
      "0",
    );
    assert.equal(JSON.parse(preview).platform, expected);
    assert.ok(
      !preview.includes(userAgent) ||
        userAgent === "Android" ||
        userAgent === "iPhone",
    );
    assert.ok(!preview.includes("private"));
  });
}

test("blob rejects arbitrary or noncanonical text even if typed as preview", () => {
  for (const text of [
    "",
    "{}",
    "secret-PII",
    "a".repeat(2049),
    JSON.stringify({
      ...JSON.parse(
        buildSupportCapsule("0.1.0", revision, "web", "0", "0", "0"),
      ),
      user: "PATIENT",
    }),
  ])
    assert.throws(() => supportCapsuleBlob(text));
});

test("build revision comes only from official repository CI matching a clean checkout", async () => {
  const { officialBuildRevision } =
    await import("../src/lib/support-build-revision");
  const env = officialEnv;
  assert.equal(
    officialBuildRevision(env, () => revision),
    revision,
  );
  for (const [key, value] of [
    ["GITHUB_ACTIONS", "false"],
    ["GITHUB_REPOSITORY", "example/private"],
    ["GITHUB_SERVER_URL", "https://example.test"],
    ["GITHUB_EVENT_NAME", "pull_request"],
    ["GITHUB_SHA", revision + "\n"],
    ["GITHUB_SHA", revision.toUpperCase()],
    ["GITHUB_SHA", "secret"],
  ]) {
    assert.equal(
      officialBuildRevision({ ...env, [key]: value }, () => {
        assert.fail("untrusted build must not probe Git");
      }),
      "unknown",
    );
  }
  assert.equal(
    officialBuildRevision({}, () => {
      assert.fail("local build must not probe Git");
    }),
    "unknown",
  );
  assert.equal(
    officialBuildRevision(env, () => "a".repeat(40)),
    "unknown",
  );
  assert.equal(
    officialBuildRevision(env, () => {
      throw new Error("C:\\private\\git");
    }),
    "unknown",
  );
});

const rejectedEvents: Array<[string, string | Buffer]> = [
  [
    "private",
    JSON.stringify({
      repository: { ...publicEvent.repository, private: true },
    }),
  ],
  [
    "private-string",
    JSON.stringify({
      repository: { ...publicEvent.repository, private: "false" },
    }),
  ],
  [
    "private-number",
    JSON.stringify({ repository: { ...publicEvent.repository, private: 0 } }),
  ],
  [
    "private-null",
    JSON.stringify({
      repository: { ...publicEvent.repository, private: null },
    }),
  ],
  [
    "private-missing",
    JSON.stringify({ repository: { full_name: "fedintsevqq/snoring-app" } }),
  ],
  [
    "repo-mismatch",
    JSON.stringify({
      repository: { ...publicEvent.repository, full_name: "example/private" },
    }),
  ],
  [
    "repo-case",
    JSON.stringify({
      repository: {
        ...publicEvent.repository,
        full_name: "FEDINTSEVQQ/snoring-app",
      },
    }),
  ],
  ["repo-missing", JSON.stringify({ repository: { private: false } })],
  ["repo-array", JSON.stringify({ repository: [publicEvent.repository] })],
  ["repo-null", '{"repository":null}'],
  ["root-array", JSON.stringify([publicEvent])],
  ["root-null", "null"],
  [
    "root-private",
    JSON.stringify({ private: false, full_name: "fedintsevqq/snoring-app" }),
  ],
  [
    "visibility-private",
    JSON.stringify({
      repository: { ...publicEvent.repository, visibility: "private" },
    }),
  ],
  [
    "visibility-internal",
    JSON.stringify({
      repository: { ...publicEvent.repository, visibility: "internal" },
    }),
  ],
  [
    "visibility-type",
    JSON.stringify({
      repository: { ...publicEvent.repository, visibility: false },
    }),
  ],
  [
    "visibility-null",
    JSON.stringify({
      repository: { ...publicEvent.repository, visibility: null },
    }),
  ],
  [
    "duplicate-root",
    '{"repository":{"full_name":"fedintsevqq/snoring-app","private":true},"repository":{"full_name":"fedintsevqq/snoring-app","private":false}}',
  ],
  [
    "duplicate-private",
    '{"repository":{"full_name":"fedintsevqq/snoring-app","private":true,"private":false}}',
  ],
  [
    "duplicate-visibility",
    '{"repository":{"full_name":"fedintsevqq/snoring-app","private":false,"visibility":"private","visibility":"public"}}',
  ],
  [
    "duplicate-escaped-private",
    String.raw`{"repository":{"full_name":"fedintsevqq/snoring-app","private":true,"priv\u0061te":false}}`,
  ],
  [
    "duplicate-escaped-root",
    String.raw`{"repository":{"private":true},"repos\u0069tory":{"full_name":"fedintsevqq/snoring-app","private":false}}`,
  ],
  [
    "duplicate-identical-value",
    '{"repository":{"full_name":"fedintsevqq/snoring-app","private":false,"private":false}}',
  ],
  [
    "duplicate-nested",
    '{"repository":{"full_name":"fedintsevqq/snoring-app","private":false},"unrelated":{"actor":"A","actor":"B"}}',
  ],
  [
    "duplicate-array-object",
    '{"repository":{"full_name":"fedintsevqq/snoring-app","private":false},"items":[{"x":1,"x":2}]}',
  ],
  [
    "duplicate-surrogate-pair",
    String.raw`{"repository":{"full_name":"fedintsevqq/snoring-app","private":false},"unrelated":{"😀":1,"\ud83d\ude00":2}}`,
  ],
  ["malformed", '{"repository":'],
  ["empty", ""],
  [
    "oversized",
    JSON.stringify({ ...publicEvent, padding: "X".repeat(1024 * 1024) }),
  ],
  [
    "invalid-utf8",
    Buffer.concat([
      Buffer.from(
        '{"repository":{"full_name":"fedintsevqq/snoring-app","private":false},"irrelevant":"',
      ),
      Buffer.from([0xff]),
      Buffer.from('"}'),
    ]),
  ],
];
for (const [name, content] of rejectedEvents) {
  test(`official event rejects ${name} without probing Git`, async () => {
    const { officialBuildRevision } =
      await import("../src/lib/support-build-revision");
    const GITHUB_EVENT_PATH = eventFixture(`${name}.json`, content);
    let probes = 0;
    assert.equal(
      officialBuildRevision({ ...officialEnv, GITHUB_EVENT_PATH }, () => {
        probes++;
        return revision;
      }),
      "unknown",
    );
    assert.equal(probes, 0);
  });
}

test("valid escaped keys, strings and distinct object scopes remain accepted", async () => {
  const { officialBuildRevision } =
    await import("../src/lib/support-build-revision");
  const content = String.raw`{
    "repos\u0069tory": {
      "full_name":"fedintsevqq\/snoring-app",
      "priv\u0061te":false
    },
    "unrelated": {
      "x": "text with \"private\":false, } [ \\",
      "nested": {"x":1},
      "items":[{"x":2},{"x":3}]
    }
  }`;
  const GITHUB_EVENT_PATH = eventFixture("valid-escaped.json", content);
  let probes = 0;
  assert.equal(
    officialBuildRevision({ ...officialEnv, GITHUB_EVENT_PATH }, () => {
      probes++;
      return revision;
    }),
    revision,
  );
  assert.equal(probes, 1);
});

test("valid deeply nested unrelated arrays do not require recursive scanning", async () => {
  const { officialBuildRevision } =
    await import("../src/lib/support-build-revision");
  const content =
    '{"repository":{"full_name":"fedintsevqq/snoring-app","private":false},"items":' +
    "[".repeat(5000) +
    '{"value":1}' +
    "]".repeat(5000) +
    "}";
  const GITHUB_EVENT_PATH = eventFixture("valid-deep.json", content);
  assert.equal(
    officialBuildRevision(
      { ...officialEnv, GITHUB_EVENT_PATH },
      () => revision,
    ),
    revision,
  );
});

test("missing, nonexistent, relative and non-file event path fail closed", async () => {
  const { officialBuildRevision } =
    await import("../src/lib/support-build-revision");
  for (const GITHUB_EVENT_PATH of [
    undefined,
    "",
    "public.json",
    join(eventFixtureDir, "nonexistent.json"),
    eventFixtureDir,
  ]) {
    let probes = 0;
    assert.equal(
      officialBuildRevision({ ...officialEnv, GITHUB_EVENT_PATH }, () => {
        probes++;
        return revision;
      }),
      "unknown",
    );
    assert.equal(probes, 0);
  }
});

test("public event metadata allows exact revision only; unrelated event content cannot be exported", async () => {
  const { officialBuildRevision } =
    await import("../src/lib/support-build-revision");
  const GITHUB_EVENT_PATH = eventFixture(
    "public-visibility.json",
    JSON.stringify({
      ...publicEvent,
      repository: { ...publicEvent.repository, visibility: "public" },
    }),
  );
  const buildRevision = officialBuildRevision(
    { ...officialEnv, GITHUB_EVENT_PATH },
    () => revision,
  );
  assert.equal(buildRevision, revision);
  const preview = buildSupportCapsule(
    "0.1.0",
    buildRevision,
    "web",
    "1",
    "0",
    "1",
  );
  assert.doesNotMatch(
    preview,
    /PATIENT-CANARY|TOKEN-CANARY|repository|public-visibility|fedintsevqq/,
  );
  assert.equal(await supportCapsuleBlob(preview).text(), preview);
});

test("export rejects noncanonical schema, duplicate/missing/reordered keys and prohibited values", () => {
  const canonical = buildSupportCapsule(
    "0.1.0",
    revision,
    "web",
    "1",
    "0",
    "1",
  );
  const mutated = [
    canonical.replace('"schemaVersion": 1', '"schemaVersion": 2'),
    canonical.replace(
      '"platform": "web"',
      '"platform": "web",\n  "platform": "web"',
    ),
    canonical.replace('"schemaVersion": 1,\n  ', ""),
    canonical.replace('"platform": "web"', '"platform": "Jane PATIENT"'),
    canonical.replace('"astV62": "bundled"', '"astV62": "ready"'),
    canonical.replace(
      '"astV62": "bundled"',
      '"astV62": {"microphone":"secret"}',
    ),
    canonical.replace('"yamnetHead": "not-bundled",', '"rawUA": "secret",'),
    canonical.replace(
      '"appVersion": "0.1.0",',
      '"__proto__": {}, "appVersion": "0.1.0",',
    ),
    ` ${canonical}`,
    `${canonical}\n`,
  ];
  for (const candidate of mutated) {
    assert.notEqual(candidate, canonical);
    assert.throws(() => supportCapsuleBlob(candidate));
  }
});
