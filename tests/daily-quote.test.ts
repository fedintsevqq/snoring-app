import assert from "node:assert/strict";
import { test } from "node:test";
import { getDailyMotivationalQuote } from "../src/lib/daily-quote";
import { DEFAULT_SETTINGS } from "../src/lib/recordings";

test("daily quote is stable for a profile and changes when the local date changes", () => {
  const profile = {
    ...DEFAULT_SETTINGS.profile,
    name: "Алексей",
    setupComplete: true,
  };
  const today = getDailyMotivationalQuote("2026-12-18", profile);
  assert.deepEqual(getDailyMotivationalQuote("2026-12-18", profile), today);
  assert.equal(today.greeting, "Алексей");
  assert.equal(today.personalized, true);
  assert.notEqual(getDailyMotivationalQuote("2026-12-19", profile).quote, "");
});

test("daily quote falls back to a neutral salutation without profile details", () => {
  const guest = getDailyMotivationalQuote(
    "2026-12-18",
    DEFAULT_SETTINGS.profile,
  );
  assert.equal(guest.greeting, "Для вас");
  assert.equal(guest.personalized, false);
  assert.ok(guest.quote.length > 10);
});
