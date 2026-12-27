import assert from "node:assert/strict";
import { test } from "node:test";
import {
  readFileSync,
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readdirSync,
  rmSync,
} from "node:fs";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";

const workflow = () =>
  readFileSync(".github/workflows/stage-qa-beta.yml", "utf8");
test("QA beta staging is manual, trusted-branch, draft-only and never clobbers existing assets", () => {
  const w = workflow();
  assert.match(w, /workflow_dispatch:/);
  assert.match(w, /refs\/heads\/feat\/mobile-local/);
  assert.match(
    w,
    /gh release create "\$TAG" --draft --prerelease --target "\$HEAD"/,
  );
  assert.doesNotMatch(
    w,
    /gh release (?:edit|delete)|--clobber|git (?:push|tag)\b/,
  );
  assert.match(w, /\.draft == true/);
  assert.match(w, /\.prerelease == true/);
  assert.match(w, /\.target_commitish == \$head/);
});
test("QA staging rejects cross-repo, wrong workflow, status, branch, commit and incomplete jobs", () => {
  const w = workflow();
  for (const text of [
    "desktop-release.yml",
    "mobile-ci.yml",
    ".head_repository.full_name",
    ".repository.full_name",
    ".head_branch",
    ".head_sha",
    ".conclusion",
    ".status",
    "Release quality gate",
    "macOS Apple Silicon",
    "macOS Intel",
    "Windows x64",
    "Linux x64",
    "Android ARM64 debug APK",
    "iOS Apple Silicon simulator (unsigned)",
  ]) {
    assert.ok(w.includes(text), text);
  }
  assert.match(w, /test "\$desktop_head" = "\$mobile_head"/);
  assert.match(w, /actions\/runs\/\$run\/attempts\/\$attempt\/jobs/);
});
test("QA staging downloads only six exact artifacts from this repository using immutable action pins", () => {
  const w = workflow();
  const paths = [
    ...w.matchAll(/uses: actions\/download-artifact@([0-9a-f]{40})/g),
  ];
  assert.equal(paths.length, 6);
  for (const name of [
    "xrapa-qa-macos-arm64",
    "xrapa-qa-macos-x64",
    "xrapa-qa-windows-x64",
    "xrapa-qa-linux-x64",
    "android-arm64-debug-apk-stable-qa",
    "ios-arm64-unsigned-simulator",
  ]) {
    assert.match(w, new RegExp("name: " + name + "\\s*$", "m"));
  }
  assert.doesNotMatch(w, /pattern:\s*xrapa/);
});
const digest = (value: string) =>
  createHash("sha256").update(value).digest("hex");
function fixture(root: string) {
  const raw = join(root, "raw");
  const create = (platform: string, name: string, value = "synthetic!") => {
    const dir = join(raw, platform);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, name), value);
    return dir;
  };
  for (const arch of ["macos-arm64", "macos-x64"]) {
    const name = "xrapa-qa-" + arch + "-synthetic.dmg";
    const dir = create(arch, name);
    writeFileSync(
      join(dir, name + ".sha256"),
      digest("synthetic!") + "  " + name + "\n",
    );
  }
  for (const [platform, names] of [
    ["windows-x64", ["xrapa-qa-windows-x64-synthetic-setup.exe"]],
    [
      "linux-x64",
      [
        "xrapa-qa-linux-x64-synthetic.deb",
        "xrapa-qa-linux-x64-synthetic.AppImage",
      ],
    ],
  ] as const) {
    for (const name of names) create(platform, name);
    writeFileSync(
      join(raw, platform, "SHA256SUMS"),
      names.map((name) => digest("synthetic!") + "  " + name + "\n").join(""),
    );
  }
  mkdirSync(join(raw, "android", "universal", "debug"), { recursive: true });
  mkdirSync(join(raw, "ios"), { recursive: true });
  execFileSync("python3", [
    "-c",
    "import sys,zipfile; z=zipfile.ZipFile(sys.argv[1], 'w'); z.writestr(sys.argv[2], 'synthetic'); z.close()",
    join(raw, "android", "universal", "debug", "app-universal-debug.apk"),
    "AndroidManifest.xml",
  ]);
  execFileSync("python3", [
    "-c",
    "import sys,zipfile; z=zipfile.ZipFile(sys.argv[1], 'w'); z.writestr(sys.argv[2], 'synthetic'); z.close()",
    join(raw, "ios", "xrapanet-ios-simulator.zip"),
    "Synthetic.app/Info.plist",
  ]);
}
function verify(root: string) {
  const script = workflow().match(
    /# BEGIN QA ASSET VERIFIER\n([\s\S]*?)\n\s*# END QA ASSET VERIFIER/,
  );
  assert.ok(script, "embedded offline verifier is missing");
  const python = script[1]
    .split("\n")
    .map((line) => line.replace(/^ {10}/, ""))
    .join("\n");
  execFileSync("python3", ["-c", python], { cwd: root, stdio: "pipe" });
}
test("QA staging verifies six synthetic platform assets and gives every artifact an independent checksum", () => {
  const root = mkdtempSync(join(tmpdir(), "xrapa-qa-stage-"));
  try {
    fixture(root);
    verify(root);
    const files = readdirSync(join(root, "verified"));
    assert.equal(files.length, 13);
    assert.ok(files.includes("xrapa-qa-android-arm64-debug.apk.sha256"));
    assert.ok(files.includes("xrapa-qa-ios-arm64-simulator.zip.sha256"));
    assert.ok(files.includes("xrapa-qa-windows-x64-SHA256SUMS"));
    assert.ok(files.includes("xrapa-qa-linux-x64-SHA256SUMS"));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
for (const [name, mutate] of [
  [
    "extra private weight",
    (root: string) =>
      writeFileSync(
        join(root, "raw", "linux-x64", "private.onnx"),
        "forbidden",
      ),
  ],
  [
    "checksum mismatch",
    (root: string) =>
      writeFileSync(
        join(
          root,
          "raw",
          "windows-x64",
          "xrapa-qa-windows-x64-synthetic-setup.exe",
        ),
        "corrupt",
      ),
  ],
  [
    "manifest traversal",
    (root: string) =>
      writeFileSync(
        join(root, "raw", "windows-x64", "SHA256SUMS"),
        digest("synthetic!") + "  ../escape.exe\n",
      ),
  ],
  [
    "duplicate checksum entry",
    (root: string) =>
      writeFileSync(
        join(root, "raw", "windows-x64", "SHA256SUMS"),
        (
          digest("synthetic!") + "  xrapa-qa-windows-x64-synthetic-setup.exe\n"
        ).repeat(2),
      ),
  ],
  [
    "missing platform asset",
    (root: string) =>
      rmSync(
        join(root, "raw", "linux-x64", "xrapa-qa-linux-x64-synthetic.deb"),
      ),
  ],
  [
    "unexpected mobile file",
    (root: string) =>
      writeFileSync(join(root, "raw", "android", "personal.wav"), "forbidden"),
  ],
  [
    "unsafe mobile archive member",
    (root: string) =>
      execFileSync("python3", [
        "-c",
        "import sys,zipfile; z=zipfile.ZipFile(sys.argv[1], 'a'); z.writestr('../escape.onnx','synthetic'); z.close()",
        join(root, "raw", "ios", "xrapanet-ios-simulator.zip"),
      ]),
  ],
] as const) {
  test(`QA artifact verifier rejects ${name} before staging`, () => {
    const root = mkdtempSync(join(tmpdir(), "xrapa-qa-stage-"));
    try {
      fixture(root);
      mutate(root);
      assert.throws(() => verify(root));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
}
