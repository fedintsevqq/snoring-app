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

test("iPhone protects keyboard visibility across rotation, inactive and resume until stable dismissal", () => {
  const source = readFileSync(ios + "NativeKeyboardDock.swift", "utf8");
  // Cloud wiring guard: actual UIKit behavior still requires the native
  // XCTest on the exact built artifact.
  assert.match(source, /UIResponder\.keyboardDidShowNotification/);
  assert.match(source, /UIResponder\.keyboardWillHideNotification/);
  assert.match(source, /UIScene\.willDeactivateNotification/);
  assert.match(source, /UIScene\.didActivateNotification/);
  assert.match(
    source,
    /window\.traitCollection\.userInterfaceIdiom == \.phone/,
  );
  assert.match(source, /activatedScene === scene/);
  assert.match(
    source,
    /previous != window\.bounds[\s\S]*?\.geometryTransition/,
  );
  assert.match(source, /keyboardLayoutGuide\.followsUndockedKeyboard = true/);
  assert.match(
    source,
    /case \.sceneSuspend:[\s\S]*?transitionProtected = visible/,
  );
  assert.match(
    source,
    /case \.resume:[\s\S]*?if geometry == \.docked[\s\S]*?visible = true/,
  );
  assert.doesNotMatch(source, /visible = geometry == \.docked/);
  assert.match(
    source,
    /case \.didHide:[\s\S]*?else if !sceneActive[\s\S]*?deferredHide = true/,
  );
  assert.match(
    source,
    /!transitionProtected &&[\s\S]*?geometry == \.accessory \|\| geometry == \.clear/,
  );
  assert.match(source, /nonDockedSamples >= 3/);
  assert.match(
    source,
    /isPhone && completed && !state\.hiding \? window\.keyboardLayoutGuide\.layoutFrame : nil/,
  );
  assert.match(
    source,
    /coverage >= bounds\.width \* 0\.75 else \{ return fallback \}/,
  );
  assert.match(source, /self\.reconciliationGeneration == generation/);
  assert.match(source, /webview\.window === window/);
  assert.match(
    source,
    /window\.windowScene\?\.activationState == \.foregroundActive/,
  );
  assert.match(source, /window\.bounds != bounds/);
  assert.match(
    source,
    /self\.state\.apply\(\.settle, geometry: evidence, isPhone: true\)/,
  );
  assert.match(
    source,
    /let visible = state\.apply\(event, geometry: evidence, isPhone: isPhone, guide: guideEvidence\)/,
  );
  assert.match(source, /publish\(visible, in: webview\)/);
});

test("opt-in keyboard trace is geometry-only and does not add IPC or page queries", () => {
  const source = readFileSync(ios + "NativeKeyboardDock.swift", "utf8");
  assert.match(source, /arguments\.contains\("--qa-keyboard-dock-trace"\)/);
  assert.match(source, /guard traceEnabled else \{ return \}/);
  assert.match(source, /NSCoder\.string\(for: window\.bounds\)/);
  assert.match(source, /frame\.map \{ NSCoder\.string\(for: \$0\) \}/);
  assert.match(source, /guide\.map \{ NSCoder\.string\(for: \$0\) \}/);
  assert.doesNotMatch(source, /NSStringFromCGRect/);
  assert.doesNotMatch(
    source,
    /document\.activeElement|querySelector|input\.value|addScriptMessageHandler/,
  );
});

test("completed raw clear and stale docked guide retain separate dismissal provenance", () => {
  const source = readFileSync(ios + "NativeKeyboardDock.swift", "utf8");
  assert.match(
    source,
    /enum DismissalOrigin: Equatable \{ case frame, explicitHide, resume \}/,
  );
  assert.match(
    source,
    /let evidence = Self\.geometry\(converted, in: window\.bounds\)/,
  );
  assert.match(
    source,
    /let guideEvidence = guide\.map \{ Self\.guideEvidence\(\$0, in: window\.bounds\) \}/,
  );
  assert.match(source, /guide: guideEvidence/);
  assert.match(
    source,
    /if dismissalOrigin == nil \{ dismissalOrigin = \.frame \}/,
  );
  assert.doesNotMatch(
    source,
    /if let guide, isDocked\(guide, in: bounds\) \{ return \.docked \}/,
  );
});

test("explicit didHide is retained even if the orientation is protected", () => {
  const source = readFileSync(ios + "NativeKeyboardDock.swift", "utf8");
  assert.match(
    source,
    /case \.didHide:[\s\S]*?else if !sceneActive[\s\S]*?else \{[\s\S]*?dismissalOrigin = \.explicitHide/,
  );
  assert.match(
    source,
    /case \.geometryTransition:[\s\S]*?if dismissalOrigin != \.explicitHide \{ clearCandidate\(\) \}/,
  );
  assert.doesNotMatch(source, /else if !transitionProtected \|\| hiding/);
});

test("reconciliation samples are chained from actual monotonic observations", () => {
  const source = readFileSync(ios + "NativeKeyboardDock.swift", "utf8");
  assert.match(source, /minimumSampleSpacing: TimeInterval = 0\.30/);
  assert.match(source, /ProcessInfo\.processInfo\.systemUptime/);
  assert.match(source, /now - previousUptime >= minimumSampleSpacing/);
  assert.match(
    source,
    /guard Self\.canSample\(after: previousUptime, at: now\)/,
  );
  assert.match(
    source,
    /remaining: remaining - 1,\s*previousUptime: now, budget: nextBudget/,
  );
  assert.match(source, /self\.reconciliationGeneration == generation/);
  assert.doesNotMatch(source, /for delay in \[/);
});

test("guide absence requires substantial horizontal coverage and bottom intersection inside the window", () => {
  const source = readFileSync(ios + "NativeKeyboardDock.swift", "utf8");
  assert.match(
    source,
    /let horizontalCoverage = min\(frame\.maxX, bounds\.maxX\) - max\(frame\.minX, bounds\.minX\)/,
  );
  assert.match(source, /horizontalCoverage >= bounds\.width \* 0\.75/);
  assert.match(source, /frame\.minY <= bounds\.maxY/);
  assert.match(source, /abs\(frame\.maxY - bounds\.maxY\) <= 2/);
  assert.match(
    source,
    /let overlap = frame\.intersection\(bounds\)[\s\S]*?overlap\.height > 0/,
  );
  assert.doesNotMatch(
    source,
    /if frame\.minY >= bounds\.maxY - 80 && frame\.height <= 80 \{ return \.clear \}/,
  );
});

test("geometry rebases and spacing retries share finite monotonic attempt and deadline budget", () => {
  const source = readFileSync(ios + "NativeKeyboardDock.swift", "utf8");
  assert.match(source, /struct ReconciliationBudget/);
  assert.match(source, /maximumAttempts = 10/);
  assert.match(source, /maximumDuration: TimeInterval = 4/);
  assert.match(source, /now - startUptime <= Self\.maximumDuration/);
  assert.match(source, /remainingAttempts -= 1/);
  assert.match(
    source,
    /var nextBudget = budget[\s\S]*?nextBudget\.consume\(at: ProcessInfo\.processInfo\.systemUptime\)/,
  );
  assert.match(
    source,
    /window\.bounds != bounds[\s\S]*?previousUptime: previousUptime, budget: nextBudget/,
  );
  assert.match(
    source,
    /guard Self\.canSample\(after: previousUptime, at: now\)[\s\S]*?previousUptime: previousUptime, budget: nextBudget/,
  );
  assert.match(source, /guard nextBudget\.withinDeadline\(at: now\)/);
  assert.match(source, /finishReconciliation\(generation\)/);
  const inner = source
    .split("private func reconcileNext(")[1]
    .split("private func trace(")[0];
  assert.doesNotMatch(inner, /scheduleReconciliation\(/);
});
