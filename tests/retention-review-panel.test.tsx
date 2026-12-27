import { test, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { JSDOM } from "jsdom";
import type { RetentionRow, Snapshot } from "../src/lib/retention-review-plan";

const dom = new JSDOM("<!doctype html><html lang='ru'><body></body></html>", {
  url: "https://retention.test/",
  pretendToBeVisual: true,
});
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  Node: dom.window.Node,
  HTMLElement: dom.window.HTMLElement,
  IS_REACT_ACT_ENVIRONMENT: true,
});
Object.defineProperty(globalThis, "navigator", {
  configurable: true,
  value: dom.window.navigator,
});
const ui = Promise.all([
  import("@testing-library/react"),
  import("../src/components/RetentionReviewPanel"),
]).then(([testing, component]) => ({ ...testing, ...component }));
afterEach(async () => (await ui).cleanup());
after(() => dom.window.close());
const DAY = 86400000,
  now = 200 * DAY;
const policy = {
  now,
  keepRecent: 2,
  desiredBytes: null,
  volumeFreeBytes: null,
  originUsedBytes: 10,
  originQuotaBytes: null,
  days: 30 as const,
};
const hash = (n: string) => n.repeat(64);
function row(id: string, age: number): RetentionRow {
  const snapshot: Snapshot = {
    recordingId: id,
    revision: hash("a"),
    audioSha256: hash("b"),
    metadataSha256: hash("c"),
    audioBytes: 100,
    parts: [{ index: 0, bytes: 100, sha256: hash("f") }],
  };
  return {
    id,
    status: "ready",
    endedAt: now - age * DAY,
    audioBytes: 100,
    pinned: false,
    active: false,
    recoveryPending: false,
    recovered: false,
    nativeImportPending: false,
    linkedAcousticProfile: false,
    privateMetadataPresent: false,
    mlDisposition: "none",
    snapshot,
    archive: {
      version: 1,
      recordingId: id,
      revision: snapshot.revision,
      destination: "external-local",
      sourceVolumeId: "local",
      externalVolumeId: "other",
      writtenContainerSha256: hash("d"),
      readbackContainerSha256: hash("d"),
      createdAt: now - age * DAY + 1,
      verifiedAt: now - 1,
      verifiedComplete: true,
      restoreProbePassed: true,
      metadataCoverage: "recording-journal-local-links",
      readback: structuredClone(snapshot),
    },
  };
}
const recent = () => [row("r1", 1), row("r2", 2)];
test("closed by default; records with no receipts never proposed, unknown independent quotas and no deletion explicit", async () => {
  const { render, screen, fireEvent, RetentionReviewPanel } = await ui;
  const rows: RetentionRow[] = [
    { id: "old", endedAt: now - 200 * DAY, status: "ready", audioBytes: null },
  ];
  render(<RetentionReviewPanel rows={rows} policy={policy} />);
  const toggle = screen.getByRole("button", { name: "План хранения аудио" });
  assert.equal(toggle.getAttribute("aria-expanded"), "false");
  assert.equal(screen.queryByRole("button", { name: "Рассчитать план" }), null);
  fireEvent.click(toggle);
  assert.equal(screen.queryByRole("status"), null);
  fireEvent.click(screen.getByRole("button", { name: "Рассчитать план" }));
  const status = screen.getByRole("status").textContent!;
  assert.match(status, /Нет подтверждений полных внешних архивов/);
  assert.match(status, /Записей для дальнейшего ручного просмотра: 0/);
  assert.match(status, /Физически свободно: неизвестно/);
  assert.match(status, /Остаток лимита приложения: неизвестно/);
  assert.match(status, /Файлы не удалены/);
  assert.ok(
    screen
      .getAllByRole("button")
      .every((b) => !b.textContent?.includes("Удалить")),
  );
});
test("policy duration changes require fresh calculation; only supplied matching archive metadata counted", async () => {
  const { render, screen, fireEvent, RetentionReviewPanel } = await ui;
  const rows = [...recent(), row("middle", 40), row("old", 100)];
  const before = structuredClone(rows);
  const view = render(<RetentionReviewPanel rows={rows} policy={policy} />);
  fireEvent.click(screen.getByRole("button", { name: "План хранения аудио" }));
  assert.equal(
    (screen.getByRole("radio", { name: "30 дней" }) as HTMLInputElement)
      .checked,
    true,
  );
  fireEvent.click(screen.getByRole("button", { name: "Рассчитать план" }));
  assert.match(
    screen.getByRole("status").textContent!,
    /Записей для дальнейшего ручного просмотра: 2/,
  );
  fireEvent.click(screen.getByRole("radio", { name: "90 дней" }));
  assert.equal(screen.queryByRole("status"), null);
  fireEvent.click(screen.getByRole("button", { name: "Рассчитать план" }));
  assert.match(
    screen.getByRole("status").textContent!,
    /Записей для дальнейшего ручного просмотра: 1/,
  );
  assert.match(
    screen.getByRole("status").textContent!,
    /Доступность внешнего носителя здесь не проверяется/,
  );
  const stale = structuredClone(rows);
  stale[3].archive!.readback.metadataSha256 = hash("9");
  view.rerender(<RetentionReviewPanel rows={stale} policy={policy} />);
  assert.match(
    screen.getByRole("status").textContent!,
    /Записей для дальнейшего ручного просмотра: 0/,
  );
  assert.match(
    screen.getByRole("status").textContent!,
    /Нет подтверждения полного внешнего архива: 1/,
  );
  assert.deepEqual(rows, before);
  fireEvent.click(screen.getByRole("button", { name: "Скрыть расчёт" }));
  assert.equal(screen.queryByRole("status"), null);
});
test("failed-safe calculation shows error rather than estimate or action", async () => {
  const { render, screen, fireEvent, RetentionReviewPanel } = await ui;
  render(
    <RetentionReviewPanel rows={[]} policy={{ ...policy, keepRecent: 0 }} />,
  );
  fireEvent.click(screen.getByRole("button", { name: "План хранения аудио" }));
  fireEvent.click(screen.getByRole("button", { name: "Рассчитать план" }));
  assert.match(
    screen.getByRole("status").textContent!,
    /Не удалось рассчитать безопасный план. Файлы не удалены/,
  );
});
