#!/bin/bash
set -euo pipefail
: "${RUNNER_TEMP:?}" "${IOS_RUNTIME:?}" "${GITHUB_ACTIONS:?}"
[[ "$GITHUB_ACTIONS" == true && "${RUNNER_OS:-}" == macOS && "$(uname -m)" == arm64 ]]
[[ "$IOS_RUNTIME" == com.apple.CoreSimulator.SimRuntime.iOS-26-2 ]]
root="$RUNNER_TEMP/ios-native-proof"
evidence="$root/evidence"
bundle=net.xrapa.hrapanet
mkdir -p "$evidence"
# Pin the actual proof and existing harness to the candidate commit, not moving branch contents.
[[ $(git hash-object tests/ios/Tests/StatusAreaProof.swift) == adeb656aa76f408cfd69fd7ffe3bf25dd7a8bd1f ]]
[[ $(git hash-object tests/ios/Tests/Smoke.swift) == 714808eb72961f9bf21c791ab3e0d206339ec6f3 ]]
[[ $(git hash-object tests/ios/project.yml) == 19367a6215a3080dbf0603ade1ae356618272fe8 ]]
app=$(python3 - "$root/app" <<'PY'
import sys
from pathlib import Path
apps = [p for p in Path(sys.argv[1]).glob('*.app') if p.is_dir() and not p.is_symlink()]
assert len(apps) == 1, 'Expected exactly one app bundle'
print(apps[0])
PY
)
python3 tests/ios/hosted/fixture.py executable-receipt "$app" > "$evidence/extracted-executable.json"
exe=$(jq -er .name "$evidence/extracted-executable.json")
[[ $(lipo -archs "$app/$exe") == arm64 ]]
xcodebuild -version > "$evidence/xcode.log"
command -v xcodegen >/dev/null || brew install xcodegen
# Prior hosted run 52219611710 stopped here: its requested 26.3.1 was absent.
# Retest only the explicitly selected, documented 26.2 + iPhone 16e profile.
xcrun simctl list runtimes -j | jq -e '{runtimes: [.runtimes[] | {identifier,version,buildversion,isAvailable}]}' > "$evidence/runtime-availability.json"
if ! jq -e --arg runtime "$IOS_RUNTIME" '.runtimes[] | select(.identifier == $runtime and .isAvailable == true) | {identifier,version,buildversion,isAvailable}' "$evidence/runtime-availability.json" > "$evidence/runtime.json"; then
  echo "BLOCKED: requested iOS 26.2 runtime is unavailable; no substitute selected" >&2
  exit 2
fi
device=com.apple.CoreSimulator.SimDeviceType.iPhone-16e
xcrun simctl list devicetypes -j | jq -e --arg device "$device" '.devicetypes[] | select(.identifier == $device) | {identifier,name}' > "$evidence/device.json"
name="Xrapa QA Hosted ${GITHUB_RUN_ID:?}-${GITHUB_RUN_ATTEMPT:?}"
udid=$(xcrun simctl create "$name" "$device" "$IOS_RUNTIME")
[[ "$udid" =~ ^[A-Fa-f0-9]{8}-[A-Fa-f0-9]{4}-[A-Fa-f0-9]{4}-[A-Fa-f0-9]{4}-[A-Fa-f0-9]{12}$ ]]
cleanup() {
  xcrun simctl shutdown "$udid" >/dev/null 2>&1 || true
  xcrun simctl delete "$udid" >/dev/null 2>&1 || true
}
trap cleanup EXIT
xcrun simctl list devices -j | jq -e --arg runtime "$IOS_RUNTIME" --arg id "$udid" --arg name "$name" '.devices[$runtime][] | select(.udid == $id and .name == $name) | {udid,name,state}' > "$evidence/simulator.json"
xcrun simctl boot "$udid"
xcrun simctl bootstatus "$udid" -b
xcrun simctl ui "$udid" appearance dark
xcrun simctl status_bar "$udid" override --time '9:41' --dataNetwork wifi --wifiMode active --wifiBars 3 --cellularMode active --cellularBars 4 --batteryState charged --batteryLevel 100
xcrun simctl install "$udid" "$app"
installed=$(xcrun simctl get_app_container "$udid" "$bundle" app)
[[ "$installed" == *"/Devices/$udid/data/Containers/Bundle/Application/"*.app ]]
python3 tests/ios/hosted/fixture.py executable-receipt "$installed" > "$evidence/installed-executable.json"
cmp "$evidence/extracted-executable.json" "$evidence/installed-executable.json"
[[ $(lipo -archs "$installed/$exe") == arm64 ]]
(cd tests/ios && xcodegen generate)
run_tests() {
  local stage="$1" count="$2"; shift 2
  local result=0
  xcodebuild -project tests/ios/XrapaQASmoke.xcodeproj -scheme XrapaUITests \
    -destination "platform=iOS Simulator,id=$udid" -parallel-testing-enabled NO \
    -resultBundlePath "$evidence/$stage.xcresult" "$@" test 2>&1 | tee "$evidence/$stage.log" || result=$?
  xcrun xcresulttool get test-results summary --path "$evidence/$stage.xcresult" > "$evidence/$stage-summary.json"
  [[ "$result" == 0 ]]
  jq -e --argjson count "$count" '.totalTestCount == $count and .passedTests == $count and .failedTests == 0 and .skippedTests == 0' "$evidence/$stage-summary.json" >/dev/null
}
run_tests onboarding 1 -only-testing:XrapaUITests/Smoke/testFreshOnboarding
# Each interrupted session is imported before seeding the next. No recorder start or model analysis.
for ordinal in 1 2; do
  xcrun simctl terminate "$udid" "$bundle" >/dev/null 2>&1 || true
  container=$(xcrun simctl get_app_container "$udid" "$bundle" data)
  [[ "$container" == *"/Devices/$udid/data/Containers/Data/Application/"* ]]
  python3 tests/ios/hosted/fixture.py seed "$container" "$ordinal" > "$evidence/fixture-$ordinal.json"
  if [[ "$ordinal" == 1 ]]; then method=testImportFirst; else method=testImportSecond; fi
  run_tests "import-$ordinal" 1 "-only-testing:XrapaUITests/HostedFixtureImport/$method"
done
run_tests native 2 \
  -only-testing:XrapaUITests/StatusAreaProof/testVoxStatusAreaVisualAndSearch \
  -only-testing:XrapaUITests/StatusAreaProof/testNativeKeyboardRotationAndBackground
# Explicit positive controls: the only acceptable landscape result retains the software keyboard.
grep -E 'Native lifecycle landscape-after-rotation: keyboard=true, visible dock tabs=0' "$evidence/native.log"
grep -E 'Native lifecycle portrait-search-dismissed: keyboard=false, visible dock tabs=5' "$evidence/native.log"
jq -n --arg sha d713811d5998735d54426d14d5b99badd7d842f4 '{status:"PASS",candidateSHA:$sha,onboarding:1,fixtureImports:2,nativeProof:2,scope:"hosted iPhone 16e/iOS 26.2 simulator synthetic keyboard/status proof only; previous iOS 26.3.1 hosted attempt blocked"}' > "$evidence/result.json"
