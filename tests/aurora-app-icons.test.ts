import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  renderAuroraSvg,
  syncMobileIcons,
} from "../scripts/generate-aurora-icons.mjs";

const root = "src-tauri/icons";
const png = (path: string) => {
  const bytes = readFileSync(path);
  assert.equal(bytes.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
  return {
    width: bytes.readUInt32BE(16),
    height: bytes.readUInt32BE(20),
    type: bytes[25],
  };
};
test("canonical Aurora SVG is a self-contained crescent and acoustic pulse, not a star logo", () => {
  const svg = readFileSync("src/app/icon.svg", "utf8");
  assert.equal(svg, renderAuroraSvg("app"));
  assert.match(svg, /viewBox="0 0 256 256"/);
  assert.match(svg, /id="aurora-crescent"/);
  assert.match(svg, /id="aurora-pulse"/);
  assert.match(svg, /#087|#080f|#080F/i);
  assert.doesNotMatch(svg, /<image|<script|href=|<text|star/i);
});
test("desktop Linux PNG and standard Windows ICO sizes contain real binary icons", () => {
  assert.deepEqual(png(root + "/icon.png"), {
    width: 512,
    height: 512,
    type: 6,
  });
  const ico = readFileSync(root + "/icon.ico");
  assert.equal(ico.readUInt16LE(0), 0);
  assert.equal(ico.readUInt16LE(2), 1);
  const sizes: number[] = [];
  for (let i = 0; i < ico.readUInt16LE(4); i++) {
    const off = 6 + i * 16;
    const w = ico[off] || 256;
    assert.equal(w, ico[off + 1] || 256);
    assert.ok(
      ico.readUInt32LE(off + 12) + ico.readUInt32LE(off + 8) <= ico.length,
    );
    sizes.push(w);
  }
  assert.deepEqual(sizes, [16, 24, 32, 48, 64, 256]);
});
test("macOS ICNS has retina representation through 1024px", () => {
  const icns = readFileSync(root + "/icon.icns");
  assert.equal(icns.toString("ascii", 0, 4), "icns");
  assert.equal(icns.readUInt32BE(4), icns.length);
  const chunks: string[] = [];
  for (let offset = 8; offset < icns.length;) {
    chunks.push(icns.toString("ascii", offset, offset + 4));
    const len = icns.readUInt32BE(offset + 4);
    assert.ok(len >= 8 && offset + len <= icns.length);
    offset += len;
  }
  for (const name of ["ic07", "ic08", "ic09", "ic10"])
    assert.ok(chunks.includes(name));
});
test("iOS generated icon set is opaque RGB at all required point scales", () => {
  const files = readdirSync(root + "/ios").filter((name) =>
    name.endsWith(".png"),
  );
  assert.equal(files.length, 18);
  for (const file of files) {
    const parsed = file.match(
      /^AppIcon-(\d+(?:\.\d+)?)(?:x\d+(?:\.\d+)?)?@(\d)x(?:-1)?\.png$/,
    );
    assert.ok(parsed, file);
    const size = Number(parsed[1]) * Number(parsed[2]);
    assert.deepEqual(
      png(root + "/ios/" + file),
      { width: size, height: size, type: 2 },
      file,
    );
  }
});
test("Android legacy, round, adaptive and monochrome icons cover five densities", () => {
  for (const [density, scale] of [
    ["mdpi", 1],
    ["hdpi", 1.5],
    ["xhdpi", 2],
    ["xxhdpi", 3],
    ["xxxhdpi", 4],
  ] as const) {
    const dir = root + "/android/mipmap-" + density;
    for (const file of ["ic_launcher.png", "ic_launcher_round.png"])
      assert.deepEqual(png(dir + "/" + file), {
        width: 48 * scale,
        height: 48 * scale,
        type: 6,
      });
    for (const file of [
      "ic_launcher_foreground.png",
      "ic_launcher_monochrome.png",
    ])
      assert.deepEqual(png(dir + "/" + file), {
        width: 108 * scale,
        height: 108 * scale,
        type: 6,
      });
  }
  for (const file of ["ic_launcher.xml", "ic_launcher_round.xml"]) {
    const xml = readFileSync(
      root + "/android/mipmap-anydpi-v26/" + file,
      "utf8",
    );
    assert.match(xml, /<adaptive-icon/);
    assert.match(xml, /@mipmap\/ic_launcher_foreground/);
    assert.match(xml, /@mipmap\/ic_launcher_monochrome/);
  }
});
test("CI explicitly syncs checked-in Aurora assets after each mobile init", () => {
  const workflow = readFileSync(".github/workflows/mobile-ci.yml", "utf8");
  for (const os of ["android", "ios"])
    assert.match(
      workflow,
      new RegExp(
        `tauri -- ${os} init[^\\n]*\\n\\s*- name: Sync Aurora icons\\n\\s*run: node scripts/generate-aurora-icons.mjs --sync-mobile ${os}`,
      ),
    );
});

test("every Android foreground and themed monochrome pixel fits the 66dp safe circle", async () => {
  const { default: sharp } = await import("sharp");
  for (const density of ["mdpi", "hdpi", "xhdpi", "xxhdpi", "xxxhdpi"]) {
    for (const file of [
      "ic_launcher_foreground.png",
      "ic_launcher_monochrome.png",
    ]) {
      const { data, info } = await sharp(
        root + "/android/mipmap-" + density + "/" + file,
      )
        .ensureAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });
      const center = (info.width - 1) / 2;
      const radius = (info.width * 33) / 108;
      let visible = 0;
      for (let y = 0; y < info.height; y++)
        for (let x = 0; x < info.width; x++) {
          if (data[(y * info.width + x) * 4 + 3] > 8) {
            visible++;
            assert.ok(
              Math.hypot(x - center, y - center) <= radius,
              density + "/" + file,
            );
          }
        }
      assert.ok(visible > info.width * info.height * 0.03);
    }
  }
});

test("mobile sync replaces icon pixels only in freshly initialized iOS and Android fixtures", async () => {
  const temp = await mkdtemp(join(tmpdir(), "aurora-mobile-sync-"));
  try {
    await mkdir(join(temp, "src-tauri"), { recursive: true });
    await cp(root, join(temp, root), { recursive: true });
    const ios = join(
      temp,
      "src-tauri/gen/apple/Assets.xcassets/AppIcon.appiconset",
    );
    const android = join(temp, "src-tauri/gen/android/app/src/main/res");
    await mkdir(ios, { recursive: true });
    await mkdir(join(android, "values"), { recursive: true });
    const catalog = JSON.stringify({
      images: [{ filename: "AppIcon-512@2x.png" }],
    });
    await writeFile(join(ios, "Contents.json"), catalog);
    await writeFile(join(ios, "AppIcon-512@2x.png"), "placeholder");
    await writeFile(join(android, "values/strings.xml"), "synthetic config");
    await syncMobileIcons("ios", temp);
    await syncMobileIcons("android", temp);
    assert.deepEqual(
      await readFile(join(ios, "AppIcon-512@2x.png")),
      await readFile(root + "/ios/AppIcon-512@2x.png"),
    );
    assert.deepEqual(
      await readFile(
        join(android, "mipmap-xxxhdpi/ic_launcher_foreground.png"),
      ),
      await readFile(
        root + "/android/mipmap-xxxhdpi/ic_launcher_foreground.png",
      ),
    );
    assert.equal(await readFile(join(ios, "Contents.json"), "utf8"), catalog);
    assert.equal(
      await readFile(join(android, "values/strings.xml"), "utf8"),
      "synthetic config",
    );
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});
