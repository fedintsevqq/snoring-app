import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const ios = "src-tauri/plugins/tauri-plugin-night-recorder/ios/Sources/";
const css = readFileSync("src/app/sleep-tools.css", "utf8");

test("iOS native keyboard hides only the floating iOS dock, including accessibility", () => {
  assert.match(
    css,
    /html\[data-native-ios-keyboard="true"\]\s+\.native-mobile:not\(\.native-android\)\s+\.mobile-glass-tabs\s*\{\s*display: none;/,
  );
  assert.match(
    css,
    /\.native-android\[data-native-android-ime="true"\] \.mobile-glass-tabs\s*\{\s*display: none;/,
  );
});

test("native iOS keyboard state is an internal UI-only notification, not user data or IPC", () => {
  const plugin = readFileSync(ios + "ExamplePlugin.swift", "utf8");
  assert.match(plugin, /NativeKeyboardDock\(webview: webview\)/);
  const source = readFileSync(ios + "NativeKeyboardDock.swift", "utf8");
  assert.match(source, /UIResponder\.keyboardWillChangeFrameNotification/);
  assert.match(source, /UIResponder\.keyboardDidHideNotification/);
  assert.match(source, /keyboardFrameEndUserInfoKey/);
  assert.match(
    source,
    /document\.documentElement\.setAttribute\('data-native-ios-keyboard', 'true'\)/,
  );
  assert.match(
    source,
    /document\.documentElement\.removeAttribute\('data-native-ios-keyboard'\)/,
  );
  assert.match(source, /removeObserver/);
  assert.doesNotMatch(
    source,
    /activeElement|input\.value|addScriptMessageHandler|@objc|invoke\(|requestAuthorization/,
  );
});

test("iPhone retains the proven keyboard session across non-docked rotation frames with dismissal recovery", () => {
  const source = readFileSync(ios + "NativeKeyboardDock.swift", "utf8");
  // Cloud wiring guard: require production notification handling to share the
  // reducer exercised by native XCTest (UIKit is unavailable on Linux).
  assert.match(source, /UIResponder\.keyboardDidShowNotification/);
  assert.match(source, /UIResponder\.keyboardWillHideNotification/);
  assert.match(source, /UIScene\.didActivateNotification/);
  assert.match(
    source,
    /window\.traitCollection\.userInterfaceIdiom == \.phone/,
  );
  assert.match(
    source,
    /isPhone && completed && !state\.hiding \? window\.keyboardLayoutGuide\.layoutFrame : nil/,
  );
  assert.match(source, /activatedScene === scene/);
  assert.match(source, /struct VisibilityState/);
  assert.match(source, /case \.didHide:\s*visible = false/);
  assert.match(source, /case \.willHide:\s*hiding = true/);
  assert.match(source, /case \.resume:[\s\S]*?visible = geometry == \.docked/);
  assert.match(
    source,
    /!isPhone \|\| hiding \|\| geometry == \.accessory \|\| geometry == \.clear/,
  );
  assert.match(
    source,
    /coverage >= bounds\.width \* 0\.75 else \{ return fallback \}/,
  );
  assert.match(
    source,
    /let visible = state\.apply\(event, geometry: evidence, isPhone: isPhone\)/,
  );
  assert.match(source, /publish\(visible, in: webview\)/);
});
