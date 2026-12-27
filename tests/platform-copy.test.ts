import assert from "node:assert/strict";
import { test } from "node:test";
import { platformCopy, resolveCopyPlatform } from "../src/lib/platform-copy";

const native = { nativeApp: true, nativeMobile: false };
const cases = [
  { ...native, platform: "MacIntel", expected: "macos" },
  { ...native, platform: "Win32", expected: "windows" },
  { ...native, platform: "Linux x86_64", expected: "linux" },
  {
    ...native,
    nativeMobile: true,
    platform: "iPhone",
    userAgent: "iPhone",
    expected: "ios",
  },
  {
    ...native,
    nativeMobile: true,
    platform: "MacIntel",
    userAgent: "Macintosh",
    expected: "ios",
  },
  {
    ...native,
    nativeMobile: true,
    platform: "Linux armv8l",
    userAgent: "Android",
    expected: "android",
  },
  {
    nativeApp: false,
    nativeMobile: false,
    platform: "MacIntel",
    expected: "web",
  },
  { nativeApp: false, nativeMobile: false, platform: "Win32", expected: "web" },
  {
    nativeApp: false,
    nativeMobile: false,
    platform: "Linux armv8l",
    userAgent: "Android",
    expected: "web",
  },
  { ...native, platform: undefined, expected: "unknown" },
] as const;
for (const fixture of cases) {
  test(`platform copy resolves ${fixture.expected} from ${fixture.platform ?? "unknown"}`, () => {
    assert.equal(resolveCopyPlatform(fixture), fixture.expected);
    const copy = platformCopy(fixture.expected);
    assert.match(copy.firstNightTip, /рядом с кроватью/);
    assert.match(copy.microphoneDenied, /Нет доступа к микрофону/);
    if (fixture.expected !== "macos") {
      assert.doesNotMatch(copy.firstNightTip, /Mac|macOS/);
      assert.doesNotMatch(copy.microphoneDenied, /Mac|macOS/);
    }
    if (fixture.expected === "windows" || fixture.expected === "linux") {
      assert.match(copy.firstNightTip, /микрофон компьютера рядом с кроватью/);
      assert.doesNotMatch(
        copy.prepareDevice,
        /Положите|Поставьте|телефон|планшет/,
      );
    }
    if (fixture.expected === "ios" || fixture.expected === "android") {
      assert.match(copy.firstNightTip, /телефон или планшет/);
      assert.match(copy.microphoneDenied, /системных настройках/);
    }
    if (fixture.expected === "web") {
      assert.match(copy.recordingWarning, /вкладку браузера/);
      assert.match(copy.microphoneDenied, /настройках браузера/);
      assert.match(copy.microphoneUnavailable, /HTTPS/);
      assert.match(copy.storageStatus(false), /Браузер/);
    } else {
      assert.doesNotMatch(copy.recordingWarning, /браузер/);
      assert.doesNotMatch(copy.microphoneUnavailable, /HTTPS|Safari|Chrome/);
      assert.doesNotMatch(copy.storageStatus(false), /браузер/i);
    }
  });
}

test("unknown copy is neutral without browser, OS, or moving a desktop", () => {
  const copy = platformCopy("unknown");
  assert.doesNotMatch(
    copy.firstNightTip,
    /Mac|Windows|Linux|телефон|Поставьте|Положите/,
  );
  assert.doesNotMatch(copy.microphoneDenied, /Mac|Windows|Linux|браузер/);
});
