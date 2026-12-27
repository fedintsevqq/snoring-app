import { spawnSync } from "node:child_process";
import {
  copyFile,
  cp,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const icons = "src-tauri/icons";
const navy = "#080F24";
const crescent =
  "M147 39C94 37 48 77 48 131C48 184 90 221 143 216C174 213 199 196 215 174C188 195 157 194 134 181C99 161 83 126 100 90C109 68 125 50 147 39Z";
const pulse =
  "M103 130C111 128 117 115 126 116C137 117 141 148 151 148C164 148 168 104 181 104C193 104 197 132 208 132C215 132 219 126 222 126";
const gradients = `<defs>
    <linearGradient id="aurora-night" x1="0" y1="0" x2="1" y2="1">
      <stop stop-color="#08172C"/>
      <stop offset="1" stop-color="#171A3C"/>
    </linearGradient>
    <radialGradient id="aurora-halo" cx=".28" cy=".2" r=".86">
      <stop stop-color="#174D73" stop-opacity=".72"/>
      <stop offset=".58" stop-color="#161F4D" stop-opacity=".18"/>
      <stop offset="1" stop-color="#080F24" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="aurora-moon" x1=".16" y1="0" x2=".82" y2="1">
      <stop stop-color="#DCFAFF"/>
      <stop offset=".30" stop-color="#43C9EC"/>
      <stop offset=".72" stop-color="#7487F8"/>
      <stop offset="1" stop-color="#CCB6FF"/>
    </linearGradient>
    <linearGradient id="aurora-wave" x1="0" y1="0" x2="1" y2="0">
      <stop stop-color="#B4F7FF"/>
      <stop offset=".52" stop-color="#62E1F7"/>
      <stop offset="1" stop-color="#CEB6FF"/>
    </linearGradient>
  </defs>`;

/** Canonical original vector artwork; foreground shares the exact two glyph paths. */
export function renderAuroraSvg(variant = "app") {
  if (!["app", "foreground", "background", "monochrome"].includes(variant))
    throw new Error("Unsupported Aurora icon variant");
  const isMono = variant === "monochrome";
  const bg = variant === "app" || variant === "background";
  const glyph = variant !== "background";
  // Explicit adaptive layers are rendered on a full 108dp canvas; their
  // content must be inside the central 66dp safe circle (including stroke).
  const adaptiveTransform =
    variant === "foreground" || variant === "monochrome"
      ? ' transform="translate(128 128) scale(.75) translate(-128 -128)"'
      : "";
  const tile =
    variant === "app"
      ? 'x="8" y="8" width="240" height="240" rx="56"'
      : 'width="256" height="256"';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256" width="256" height="256">
  ${isMono ? "" : gradients}
  ${
    bg
      ? `<rect ${tile} fill="url(#aurora-night)"/>
  <rect ${tile} fill="url(#aurora-halo)"/>`
      : ""
  }
  ${variant === "app" ? `<rect x="8.75" y="8.75" width="238.5" height="238.5" rx="55.25" fill="none" stroke="#6885BF" stroke-opacity=".42" stroke-width="1.5"/>` : ""}
  ${
    glyph
      ? `<path id="aurora-crescent"${adaptiveTransform} d="${crescent}" fill="${isMono ? "#FFFFFF" : "url(#aurora-moon)"}"/>
  <path id="aurora-pulse"${adaptiveTransform} d="${pulse}" fill="none" stroke="${isMono ? "#FFFFFF" : "url(#aurora-wave)"}" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/>`
      : ""
  }
</svg>
`;
}

function assertIconName(filename) {
  if (!/^AppIcon-[0-9.]+(?:x[0-9.]+)?@[123]x(?:-1)?\.png$/.test(filename))
    throw new Error("Unexpected generated iOS icon filename");
}

/** Copy only icon assets; never regenerate or change native project configuration. */
export async function syncMobileIcons(platform, base = root) {
  const iconDir = join(base, icons);
  if (platform === "ios") {
    const target = join(
      base,
      "src-tauri/gen/apple/Assets.xcassets/AppIcon.appiconset",
    );
    const contents = JSON.parse(
      await readFile(join(target, "Contents.json"), "utf8"),
    );
    if (!Array.isArray(contents.images) || !contents.images.length)
      throw new Error("Missing generated iOS app icon catalog");
    for (const { filename } of contents.images) {
      if (typeof filename !== "string")
        throw new Error("Missing iOS icon filename");
      assertIconName(filename);
      if (!(await stat(join(iconDir, "ios", filename))).isFile())
        throw new Error("Missing Aurora iOS icon");
    }
    for (const filename of new Set(
      contents.images.map((image) => image.filename),
    )) {
      await copyFile(join(iconDir, "ios", filename), join(target, filename));
    }
  } else if (platform === "android") {
    const target = join(base, "src-tauri/gen/android/app/src/main/res");
    if (!(await stat(target)).isDirectory())
      throw new Error("Android project is not initialized");
    // Tauri's generated launcher resources are isolated to these mipmap/values names.
    const source = join(iconDir, "android");
    for (const folder of await readdir(source, { withFileTypes: true })) {
      if (
        !folder.isDirectory() ||
        !/^(?:mipmap-[a-z0-9-]+|values)$/.test(folder.name)
      )
        throw new Error("Unexpected Android icon resource directory");
      const dest = join(target, folder.name);
      await mkdir(dest, { recursive: true });
      for (const entry of await readdir(join(source, folder.name), {
        withFileTypes: true,
      })) {
        if (
          !entry.isFile() ||
          !/^ic_launcher(?:_[a-z]+)?\.(?:png|xml)$/.test(entry.name)
        )
          throw new Error("Unexpected Android icon resource");
        await copyFile(
          join(source, folder.name, entry.name),
          join(dest, entry.name),
        );
      }
    }
  } else throw new Error("Expected --sync-mobile ios or android");
}

export async function generateAuroraIcons() {
  const temp = await mkdtemp(join(tmpdir(), "xrapa-aurora-icons-"));
  const out = join(temp, "generated");
  try {
    for (const variant of ["app", "foreground", "background", "monochrome"])
      await writeFile(join(temp, variant + ".svg"), renderAuroraSvg(variant));
    const manifest = {
      default: "app.svg",
      bg_color: navy,
      android_bg: "background.svg",
      android_fg: "foreground.svg",
      // Explicit foreground artwork already accounts for the safe circle.
      android_fg_scale: 100,
      android_monochrome: "monochrome.svg",
    };
    const manifestPath = join(temp, "manifest.json");
    await writeFile(manifestPath, JSON.stringify(manifest));
    const cli = join(root, "node_modules/@tauri-apps/cli/tauri.js");
    const result = spawnSync(
      process.execPath,
      [cli, "icon", manifestPath, "--output", out],
      {
        cwd: root,
        stdio: "inherit",
        shell: false,
      },
    );
    if (result.error) throw result.error;
    if (result.status !== 0) throw new Error("Tauri icon generation failed");

    // App Store requires RGB icons without an alpha channel. Next's pinned
    // Sharp dependency strips Tauri's RGBA channel after flattening on navy.
    const { default: sharp } = await import("sharp");
    const dest = join(root, icons);
    await mkdir(dest, { recursive: true });
    for (const filename of [
      "icon.png",
      "icon.ico",
      "icon.icns",
      "32x32.png",
      "64x64.png",
      "128x128.png",
      "128x128@2x.png",
    ])
      await copyFile(join(out, filename), join(dest, filename));
    await mkdir(join(dest, "ios"), { recursive: true });
    for (const filename of await readdir(join(out, "ios"))) {
      assertIconName(filename);
      await sharp(join(out, "ios", filename))
        .flatten({ background: navy })
        .removeAlpha()
        .png({ compressionLevel: 9 })
        .toFile(join(dest, "ios", filename));
    }
    await cp(join(out, "android"), join(dest, "android"), {
      recursive: true,
      force: true,
    });
    // Android's round launcher should also be adaptive, not just legacy PNG.
    await copyFile(
      join(dest, "android/mipmap-anydpi-v26/ic_launcher.xml"),
      join(dest, "android/mipmap-anydpi-v26/ic_launcher_round.xml"),
    );
    await writeFile(join(root, "src/app/icon.svg"), renderAuroraSvg("app"));
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}

async function main() {
  const args = process.argv.slice(2);
  if (!args.length) await generateAuroraIcons();
  else if (args.length === 2 && args[0] === "--sync-mobile")
    await syncMobileIcons(args[1]);
  else
    throw new Error(
      "Usage: node scripts/generate-aurora-icons.mjs [--sync-mobile ios|android]",
    );
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
