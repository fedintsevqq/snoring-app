import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { PREVIEW_ERROR_PATTERN } from "./preview-status.mjs";

test("preview waits recognize the actual activation error without fake playback", () => {
  const pattern = new RegExp(PREVIEW_ERROR_PATTERN, "i");
  assert.match(
    "Звук не удалось активировать. Проверьте устройство вывода звука.",
    pattern,
  );
  assert.match("Не удалось воспроизвести будильник.", pattern);
  assert.match("Файл мелодии недоступен.", pattern);
  assert.doesNotMatch("Будильник сохранён.", pattern);
  assert.doesNotMatch("Не удалось сохранить будильник.", pattern);
  const harness = readFileSync(
    new URL("./matrix.mjs", import.meta.url),
    "utf8",
  );
  assert.match(harness, /errorPattern: PREVIEW_ERROR_PATTERN/);
  assert.match(harness, /start\.state === "running"/);
  assert.match(harness, /ended\.stops\.some/);
});

test("retention age choices have dedicated wrapping full-size native labels", () => {
  const component = readFileSync(
    new URL("../../src/components/RetentionReviewPanel.tsx", import.meta.url),
    "utf8",
  );
  const theme = readFileSync(
    new URL("../../src/app/theme.css", import.meta.url),
    "utf8",
  );
  assert.match(component, /className="retention-age-options"/);
  assert.match(component, /className="retention-age-choice"/);
  assert.match(theme, /\.retention-age-options\s*\{[^}]*flex-wrap:\s*wrap/);
  assert.match(
    theme,
    /\.retention-age-choice\s*\{[^}]*min-inline-size:\s*44px[^}]*min-block-size:\s*44px/,
  );
});
