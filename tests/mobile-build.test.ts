import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { execFileSync } from "node:child_process";

const androidScript = resolve("scripts/mobile-android-manifest.mjs");
const iosScript = resolve("scripts/mobile-apply-csp.mjs");

test("Android generated manifest disables cloud backup and device transfer, idempotently", async () => {
  const root = await mkdtemp(join(tmpdir(), "xrapa-mobile-manifest-"));
  try {
    const main = join(root, "src-tauri/gen/android/app/src/main");
    const manifest = join(main, "AndroidManifest.xml");
    const activity = join(main, "java/net/xrapa/hrapanet/MainActivity.kt");
    await mkdir(join(main, "java/net/xrapa/hrapanet"), { recursive: true });
    await writeFile(
      activity,
      `package net.xrapa.hrapanet

import android.os.Bundle
import androidx.activity.enableEdgeToEdge

class MainActivity : TauriActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    // Preserve generated/custom lifecycle code.
  }
}
`,
    );
    await writeFile(
      manifest,
      '<manifest xmlns:android="http://schemas.android.com/apk/res/android"><application android:allowBackup="true" android:label="XrapaNet"><activity android:name=".MainActivity" /></application></manifest>',
    );
    execFileSync(process.execPath, [androidScript], { cwd: root });
    const first = await readFile(manifest, "utf8");
    assert.match(first, /android:allowBackup="false"/);
    assert.match(first, /android:fullBackupContent="false"/);
    assert.match(first, /android:dataExtractionRules="@xml\/xrapa_no_backup"/);
    assert.match(first, /android:name="\.MainActivity"/);
    assert.match(first, /android:windowSoftInputMode="adjustResize"/);
    const kotlin = await readFile(activity, "utf8");
    assert.match(kotlin, /package net\.xrapa\.hrapanet/);
    assert.match(kotlin, /super\.onCreate\(savedInstanceState\)/);
    assert.match(kotlin, /Preserve generated\/custom lifecycle code/);
    assert.match(kotlin, /SystemBarStyle\.dark\(Color\.TRANSPARENT\)/);
    assert.match(kotlin, /findViewById<View>\(android\.R\.id\.content\)/);
    assert.match(
      kotlin,
      /WindowInsetsCompat\.Type\.systemBars\(\) or[\s\S]*WindowInsetsCompat\.Type\.displayCutout\(\) or[\s\S]*WindowInsetsCompat\.Type\.ime\(\)/,
    );
    assert.match(kotlin, /baseLeft \+ safe\.left/);
    assert.match(kotlin, /baseBottom \+ safe\.bottom/);
    assert.match(kotlin, /WindowInsetsCompat\.CONSUMED/);
    assert.match(kotlin, /ViewCompat\.requestApplyInsets/);
    assert.match(kotlin, /SOFT_INPUT_ADJUST_RESIZE/);
    const rules = await readFile(
      join(main, "res/xml/xrapa_no_backup.xml"),
      "utf8",
    );
    assert.match(
      rules,
      /<cloud-backup>[\s\S]*<exclude domain="database" path="\."/,
    );
    assert.match(
      rules,
      /<device-transfer>[\s\S]*<exclude domain="root" path="\."/,
    );
    execFileSync(process.execPath, [androidScript], { cwd: root });
    assert.equal(await readFile(manifest, "utf8"), first);
    assert.equal(await readFile(activity, "utf8"), kotlin);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("iOS generated config retains window and platform settings and applies strict build CSP", async () => {
  const root = await mkdtemp(join(tmpdir(), "xrapa-mobile-csp-"));
  try {
    const tauri = join(root, "src-tauri");
    await mkdir(tauri, { recursive: true });
    const platform = join(tauri, "tauri.ios.conf.json");
    await writeFile(
      platform,
      JSON.stringify({
        app: { windows: [{ label: "main" }] },
        bundle: { iOS: { infoPlist: "Info.ios.plist" } },
      }),
    );
    await writeFile(
      join(tauri, "security.generated.conf.json"),
      JSON.stringify({
        app: {
          security: {
            csp: "default-src 'self'; script-src 'self' 'sha256-example'",
          },
        },
        build: { beforeBuildCommand: "" },
      }),
    );
    execFileSync(process.execPath, [iosScript, "ios"], { cwd: root });
    const config = JSON.parse(await readFile(platform, "utf8"));
    assert.equal(config.app.windows[0].label, "main");
    assert.equal(config.bundle.iOS.infoPlist, "Info.ios.plist");
    assert.equal(config.build.beforeBuildCommand, "");
    assert.match(config.app.security.csp, /sha256-example/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
