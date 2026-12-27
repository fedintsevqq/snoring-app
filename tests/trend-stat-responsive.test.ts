import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const css = readFileSync("src/app/sleep-tools.css", "utf8");
test("narrow Dynamics metric cards reset legacy horizontal child placement", () => {
  assert.match(
    css,
    /@media \(max-width: 480px\)\s*\{\s*\.trend-stats \.trend-stat\s*\{[^}]*grid-template-columns:\s*minmax\(0, 1fr\)/,
  );
  assert.match(
    css,
    /\.trend-stats \.trend-stat > :is\(\.trend-stat-icon, span, b, small\)\s*\{[^}]*grid-column:\s*1;[^}]*grid-row:\s*auto;/,
  );
});
test("odd last Dynamics metric fills the narrow grid instead of leaving half a row", () => {
  assert.match(
    css,
    /\.trend-stats \.trend-stat:last-child:nth-child\(odd\)\s*\{\s*grid-column:\s*1\s*\/\s*-1;/,
  );
});
