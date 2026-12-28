import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  voxFloatingVisibility,
  voxSheetViewport,
} from "../src/lib/vox-floating-state";

for (const recording of [false, true]) {
  for (const otherModal of [false, true]) {
    for (const keyboard of [false, true]) {
      for (const open of [false, true]) {
        test(`visibility recording=${recording} modal=${otherModal} keyboard=${keyboard} open=${open}`, () => {
          const state = voxFloatingVisibility(
            { recording, otherModal, keyboard },
            open,
          );
          assert.equal(
            state.launcherHidden,
            recording || otherModal || keyboard,
          );
          assert.equal(
            state.canOpen,
            !(recording || otherModal || keyboard || open),
          );
          assert.equal(state.mustClose, open && (recording || otherModal));
        });
      }
    }
  }
}

for (const [layout, visual, top, expected] of [
  [800, 800, 0, { height: 800, top: 0 }],
  [800, 400, 23, { height: 400, top: 23 }],
  [800, 300, 900, { height: 300, top: 500 }],
  [800, 1000, 40, { height: 800, top: 0 }],
  [800, 300, -10, { height: 300, top: 0 }],
  [360, 140, 50, { height: 140, top: 50 }],
  [NaN, 400, 0, null],
  [800, Infinity, 0, null],
  [800, 0, 0, null],
  [800, 400, Infinity, null],
] as const) {
  test(`viewport ${layout}/${visual}/${top}`, () => {
    assert.deepEqual(voxSheetViewport(layout, visual, top), expected);
  });
}

test("isolated sheet CSS preserves local safe areas, reading order and reduced motion", () => {
  const css = readFileSync(
    new URL("../src/app/vox-floating-assistant.css", import.meta.url),
    "utf8",
  );
  assert.match(
    css,
    /inset-block-end: calc\(100px \+ env\(safe-area-inset-bottom/,
  );
  assert.match(css, /\.vox-floating-launcher\[hidden\]/);
  assert.match(css, /data-native-ios-keyboard="true"/);
  assert.match(css, /data-native-android-ime="true"/);
  assert.match(css, /\.vox-floating-sheet\[open\]/);
  assert.match(css, /min-height: 44px/);
  assert.match(css, /@media \(max-width: 760px\)/);
  assert.match(css, /@media \(max-width: 360px\)/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
  assert.doesNotMatch(css, /backdrop-filter:|\btransform:/);
});
