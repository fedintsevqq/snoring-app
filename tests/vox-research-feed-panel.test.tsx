import { test, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { JSDOM } from "jsdom";
const dom = new JSDOM("<!doctype html><html lang='ru'><body></body></html>", {
  url: "https://vox-local.test",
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
  import("../src/components/VoxMedicalHelpPanel"),
]).then(([a, b]) => ({ ...a, ...b }));
afterEach(async () => (await ui).cleanup());
after(() => dom.window.close());
test("research disclosure never fetches automatically; explicit refresh failure is honest", async () => {
  const { render, fireEvent, within, waitFor, VoxMedicalHelpPanel } = await ui;
  const old = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    return new Response("not found", { status: 404 });
  };
  try {
    const v = render(<VoxMedicalHelpPanel />);
    const panel = v.getByRole("region", { name: "Научные публикации Вокса" });
    assert.equal(calls, 0);
    const details = panel.querySelector("details")!;
    details.open = true;
    fireEvent(details, new dom.window.Event("toggle", { bubbles: true }));
    assert.equal(calls, 0);
    fireEvent.click(
      within(panel).getByRole("button", { name: "Обновить публикации" }),
    );
    await waitFor(() =>
      assert.match(
        within(panel).getByRole("status").textContent ?? "",
        /не опубликован|недоступно/i,
      ),
    );
    assert.equal(calls, 1);
    assert.ok(within(panel).getByLabelText("Импортировать JSON публикаций"));
    assert.match(panel.textContent ?? "", /не рекомендац|не проверен/i);
  } finally {
    globalThis.fetch = old;
  }
});

test("manual bounded JSON import preserves quarantined metadata, literal titles, no automatic fetch, and clear", async () => {
  const { render, fireEvent, within, waitFor, VoxMedicalHelpPanel } = await ui;
  const old = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    throw new Error("unexpected fetch");
  };
  try {
    const v = render(<VoxMedicalHelpPanel />);
    const panel = v.getByRole("region", { name: "Научные публикации Вокса" });
    const details = panel.querySelector("details")!;
    details.open = true;
    fireEvent(details, new dom.window.Event("toggle", { bubbles: true }));
    const body = JSON.stringify({
      schema: "vox-public-research-feed/1",
      generatedAt: "2026-12-27T09:00:00.000Z",
      freshnessTargetHours: 24,
      queryPolicy: "fixed-public-topics-no-personal-data",
      clinicalRagEligible: false,
      reviewPolicy:
        "human-review-required; metadata-only; no abstract or full text",
      complete: false,
      sourceChecks: [
        { topicId: "sleep-apnea-acoustics", source: "pubmed", status: "ok" },
      ],
      retractionChecks: [],
      records: [
        {
          pmid: "43210",
          doi: null,
          title: "<img src=evil.invalid> Synthetic metadata",
          journal: null,
          published: "2027-01-03",
          publicationTypes: ["Preprint"],
          evidenceClass: "preprint",
          sources: ["pubmed"],
          topicIds: ["sleep-apnea-acoustics"],
          referenceUrl: "https://evil.invalid",
          reviewStatus: "unreviewed",
          clinicalRagEligible: false,
          retractionStatus: "unknown",
        },
      ],
    });
    const file = new dom.window.File([body], "private-filename.json", {
      type: "application/json",
    });
    Object.defineProperty(file, "arrayBuffer", {
      value: async () => new TextEncoder().encode(body).buffer,
    });
    const picker = within(panel).getByLabelText(
      "Импортировать JSON публикаций",
    );
    fireEvent.change(picker, { target: { files: [file] } });
    await waitFor(() =>
      assert.match(
        within(panel).getByRole("status").textContent ?? "",
        /Загружено записей: 1/,
      ),
    );
    const row = within(panel)
      .getByText("<img src=evil.invalid> Synthetic metadata")
      .closest("details")!;
    row.open = true;
    fireEvent(row, new dom.window.Event("toggle", { bubbles: true }));
    assert.match(row.textContent ?? "", /Препринт/);
    assert.match(row.textContent ?? "", /Дата позже даты выгрузки/);
    assert.match(row.textContent ?? "", /Статус отзыва неизвестен/);
    assert.match(
      row.textContent ?? "",
      /https:\/\/pubmed.ncbi.nlm.nih.gov\/43210\//,
    );
    assert.equal(row.querySelector("a,img,iframe"), null);
    assert.doesNotMatch(
      panel.textContent ?? "",
      /https:\/\/evil.invalid|private-filename/,
    );
    const oversized = new dom.window.File(["{}"], "oversize.json", {
      type: "application/json",
    });
    Object.defineProperty(oversized, "size", { value: 262145 });
    Object.defineProperty(oversized, "arrayBuffer", {
      value: () => assert.fail("oversized must not be read"),
    });
    fireEvent.change(picker, { target: { files: [oversized] } });
    await waitFor(() =>
      assert.match(
        within(panel).getByRole("status").textContent ?? "",
        /Файл не принят/,
      ),
    );
    assert.match(panel.textContent ?? "", /Synthetic metadata/);
    fireEvent.click(
      within(panel).getByRole("button", { name: "Очистить список" }),
    );
    assert.doesNotMatch(panel.textContent ?? "", /Synthetic metadata/);
    assert.equal(calls, 0);
  } finally {
    globalThis.fetch = old;
  }
});
