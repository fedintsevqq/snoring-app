import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = (file: string) =>
  readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
const nativeRoot = "src-tauri/plugins/tauri-plugin-night-recorder/ios/Sources/";

test("iOS uses Tauri's public host hook, not WebKit keyboard offset guesses", () => {
  const plugin = read(nativeRoot + "ExamplePlugin.swift");
  const cover = read(nativeRoot + "NativeStatusBarCover.swift");
  assert.match(plugin, /override func load\(webview: WKWebView\)/);
  assert.match(plugin, /NativeStatusBarCover\.install\(above: webview\)/);
  assert.match(cover, /host\.insertSubview\(cover, aboveSubview: webview\)/);
  assert.match(
    cover,
    /cover\.topAnchor\.constraint\(equalTo: host\.topAnchor\)/,
  );
  assert.match(
    cover,
    /cover\.bottomAnchor\.constraint\(equalTo: host\.safeAreaLayoutGuide\.topAnchor\)/,
  );
  assert.match(cover, /cover\.isUserInteractionEnabled = false/);
  assert.match(cover, /cover\.accessibilityElementsHidden = true/);
  assert.doesNotMatch(
    cover,
    /keyboardWill|evaluateJavaScript|scrollView\.contentOffset|setStatusBarHidden/,
  );
});

test("failed CSS safe-area paint masks retired, Android and modal geometry are retained", () => {
  const page = read("src/app/page.tsx");
  const css = read("src/app/sleep-tools.css");
  assert.doesNotMatch(page, /bindNativeIosStatusArea/);
  assert.doesNotMatch(
    css,
    /data-native-ios-status-shield|--native-ios-status-origin-limit/,
  );
  assert.match(page, /bindNativeAndroidIme/);
  assert.match(css, /data-native-keyboard-shield="true"/);
});
