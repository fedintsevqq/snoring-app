import assert from "node:assert/strict";
import test from "node:test";
import { buildSupportReport } from "../src/lib/feedback";

test("support report only serializes explicitly supplied issue details and platform", () => {
  const report = buildSupportReport(
    "Кнопка экспорта не сработала",
    "Открыл настройки; нажал экспорт",
    "macOS test agent",
  );

  assert.match(report, /Кнопка экспорта не сработала/);
  assert.match(report, /Открыл настройки/);
  assert.match(report, /macOS test agent/);
  assert.match(report, /Версия приложения: 0\.1\.0/);
  assert.doesNotMatch(report, /audio blob|knownConditions|private profile/i);
  assert.match(
    report,
    /Аудиозаписи, данные профиля и дневника автоматически не добавлялись/,
  );
});
