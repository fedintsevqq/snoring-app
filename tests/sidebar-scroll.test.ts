import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const css = readFileSync("src/app/theme.css", "utf8");
test("fixed non-native sidebar is an independent vertical scroll container", () => {
  assert.match(
    css,
    /\.app-shell:not\(\.native-mobile\) > \.sidebar\s*\{[^}]*overflow-y:\s*auto;[^}]*overscroll-behavior-y:\s*contain;[^}]*scroll-padding-block:/,
  );
});
test("sidebar branding, navigation and footer retain natural size in short windows", () => {
  assert.match(
    css,
    /\.app-shell:not\(\.native-mobile\)\s*> \.sidebar\s*> :is\(\.brand, \.workspace, \.side-nav, \.sidebar-bottom\)\s*\{\s*flex-shrink:\s*0;/,
  );
});
