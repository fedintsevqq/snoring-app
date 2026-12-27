import { readFile, writeFile } from "node:fs/promises";

// Xcode invokes a generated Rust build phase rather than `tauri ios build`.
// On a disposable CI checkout merge the static frontend's exact script hashes
// into the platform overlay so the same CSP is used in the simulator bundle.
const platform = process.argv[2];
if (platform !== "ios" && platform !== "android") {
  throw new Error("Expected ios or android");
}
const path = `src-tauri/tauri.${platform}.conf.json`;
const config = JSON.parse(await readFile(path, "utf8"));
const generated = JSON.parse(
  await readFile("src-tauri/security.generated.conf.json", "utf8"),
);
config.app = {
  ...config.app,
  security: { ...config.app?.security, ...generated.app.security },
};
config.build = { ...config.build, ...generated.build };
await writeFile(path, `${JSON.stringify(config, null, 2)}\n`);
