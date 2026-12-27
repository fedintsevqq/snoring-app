import { mkdir, readFile, writeFile } from "node:fs/promises";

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
    : tag.replace(/>$/, ` android:${name}="${value}">`);
}
const updated = manifest.replace(application, (tag) => {
  tag = setAttribute(tag, "allowBackup", "false");
  tag = setAttribute(tag, "fullBackupContent", "false");
  return setAttribute(tag, "dataExtractionRules", "@xml/xrapa_no_backup");
});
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
