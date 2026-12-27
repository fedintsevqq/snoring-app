import { mkdir, readFile, writeFile, readdir } from "node:fs/promises";

// The Tauri Android project is generated, not committed. Configure the app's
// own manifest, rather than relying on a lower-priority library manifest.
const main = "src-tauri/gen/android/app/src/main";
const manifestPath = `${main}/AndroidManifest.xml`;
const manifest = await readFile(manifestPath, "utf8");
const application = /<application\b[^>]*>/;
if (!application.test(manifest)) throw new Error("Missing Android application");
function setAttribute(tag, name, value) {
  const attribute = new RegExp(`\\bandroid:${name}="[^"]*"`);
  return attribute.test(tag)
    ? tag.replace(attribute, `android:${name}="${value}"`)
    : tag.replace(/(\s*\/?>)$/, ` android:${name}="${value}"$1`);
}
const activityPattern =
  /<activity\b(?=[^>]*\bandroid:name="(?:[^"]*\.)?MainActivity")[^>]*>/g;
if ([...manifest.matchAll(activityPattern)].length !== 1)
  throw new Error("Missing or ambiguous generated Android MainActivity");
const updated = manifest
  .replace(application, (tag) => {
    tag = setAttribute(tag, "allowBackup", "false");
    tag = setAttribute(tag, "fullBackupContent", "false");
    return setAttribute(tag, "dataExtractionRules", "@xml/xrapa_no_backup");
  })
  .replace(activityPattern, (tag) =>
    setAttribute(tag, "windowSoftInputMode", "adjustResize"),
  );

async function findMainActivities(directory) {
  const result = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = `${directory}/${entry.name}`;
    if (entry.isDirectory()) result.push(...(await findMainActivities(path)));
    else if (entry.isFile() && entry.name === "MainActivity.kt")
      result.push(path);
  }
  return result;
}

function patchActivity(source) {
  const marker = "// XRAPA_NATIVE_INSETS_V1";
  if (source.includes(marker)) {
    if (
      !source.includes("configureXrapaInsets()") ||
      !source.includes("WindowInsetsCompat.CONSUMED")
    )
      throw new Error("Incomplete Xrapa Android inset patch");
    return source;
  }
  // The installed Tauri CLI template calls enableEdgeToEdge before super.
  // Keep TauriActivity inheritance and any unrelated lifecycle code.
  const edge = /enableEdgeToEdge\(\s*\)/g;
  const superCreate = /super\.onCreate\(savedInstanceState\)/g;
  if (
    [...source.matchAll(edge)].length !== 1 ||
    [...source.matchAll(superCreate)].length !== 1 ||
    !/class MainActivity\s*:\s*TauriActivity\(\)/.test(source)
  )
    throw new Error(
      "Tauri Android MainActivity template changed; review inset patch",
    );

  const imports = [
    "android.graphics.Color",
    "android.os.Build",
    "android.view.View",
    "android.view.WindowManager",
    "androidx.activity.SystemBarStyle",
    "androidx.core.view.ViewCompat",
    "androidx.core.view.WindowInsetsCompat",
  ].filter((name) => !source.includes(`import ${name}\n`));
  const packageLine = /^package[^\n]+\n/m;
  if (!packageLine.test(source)) throw new Error("Missing Kotlin package");
  let patch = source
    .replace(
      packageLine,
      (line) =>
        `${line}\n${imports.map((name) => `import ${name}`).join("\n")}\n`,
    )
    .replace(
      edge,
      `enableEdgeToEdge(
      statusBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
      navigationBarStyle = SystemBarStyle.dark(Color.TRANSPARENT)
    )`,
    )
    .replace(superCreate, (call) => `${call}\n    configureXrapaInsets()`);

  // The Activity's stable android.R.id.content frame surrounds the WebView
  // even when Wry attaches it after onCreate. Consume native insets exactly
  // once at that frame so CSS safe-area values cannot add the same bars again.
  const lastBrace = patch.lastIndexOf("}");
  if (lastBrace < 0) throw new Error("Missing Kotlin class body");
  const method = `
  ${marker}
  @Suppress("DEPRECATION")
  private fun configureXrapaInsets() {
    window.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE)
    val background = Color.rgb(8, 11, 20)
    window.decorView.setBackgroundColor(background)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      window.isNavigationBarContrastEnforced = false
      window.isStatusBarContrastEnforced = false
    }
    val root = findViewById<View>(android.R.id.content)
    root.setBackgroundColor(background)
    val baseLeft = root.paddingLeft
    val baseTop = root.paddingTop
    val baseRight = root.paddingRight
    val baseBottom = root.paddingBottom
    ViewCompat.setOnApplyWindowInsetsListener(root) { view, insets ->
      // The bitwise union uses the largest inset on each edge, rather than
      // summing IME and navigation heights. Works in landscape and 3-button mode.
      val safe = insets.getInsets(
        WindowInsetsCompat.Type.systemBars() or
          WindowInsetsCompat.Type.displayCutout() or
          WindowInsetsCompat.Type.ime()
      )
      view.setPadding(
        baseLeft + safe.left,
        baseTop + safe.top,
        baseRight + safe.right,
        baseBottom + safe.bottom
      )
      WindowInsetsCompat.CONSUMED
    }
    if (root.isAttachedToWindow) {
      ViewCompat.requestApplyInsets(root)
    } else {
      root.addOnAttachStateChangeListener(object : View.OnAttachStateChangeListener {
        override fun onViewAttachedToWindow(view: View) {
          view.removeOnAttachStateChangeListener(this)
          ViewCompat.requestApplyInsets(view)
        }
        override fun onViewDetachedFromWindow(view: View) = Unit
      })
    }
  }
`;
  patch = patch.slice(0, lastBrace) + method + patch.slice(lastBrace);
  return patch;
}

const activities = await findMainActivities(main);
if (activities.length !== 1)
  throw new Error("Missing or ambiguous generated MainActivity.kt");
const activityPath = activities[0];
const activity = await readFile(activityPath, "utf8");
const patchedActivity = patchActivity(activity);
await writeFile(activityPath, patchedActivity);
await writeFile(manifestPath, updated);
await mkdir(`${main}/res/xml`, { recursive: true });
const domains = [
  "root",
  "file",
  "database",
  "sharedpref",
  "external",
  "device_root",
  "device_file",
  "device_database",
  "device_sharedpref",
];
const excludes = domains
  .map((domain) => `    <exclude domain="${domain}" path="." />`)
  .join("\n");
await writeFile(
  `${main}/res/xml/xrapa_no_backup.xml`,
  `<?xml version="1.0" encoding="utf-8"?>\n<data-extraction-rules>\n  <cloud-backup>\n${excludes}\n  </cloud-backup>\n  <device-transfer>\n${excludes}\n  </device-transfer>\n</data-extraction-rules>\n`,
);
