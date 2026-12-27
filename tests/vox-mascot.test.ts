import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement, Fragment } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { JSDOM } from "jsdom";
import { VoxMascot } from "../src/components/VoxMascot";

function renderMascots(...sizes: number[]) {
  const markup = renderToStaticMarkup(
    createElement(
      Fragment,
      null,
      ...sizes.map((size) =>
        createElement(VoxMascot, { key: size, size, className: "fixture" }),
      ),
    ),
  );
  return new JSDOM(markup).window.document;
}

test("Vox mascot is compact, scalable and decorative by default at both supported sizes", () => {
  const doc = renderMascots(24, 72);
  for (const [index, svg] of Array.from(
    doc.querySelectorAll("svg"),
  ).entries()) {
    const size = [24, 72][index];
    assert.equal(svg.getAttribute("width"), String(size));
    assert.equal(svg.getAttribute("height"), String(size));
    assert.equal(svg.getAttribute("viewBox"), "0 0 96 96");
    assert.equal(svg.getAttribute("aria-hidden"), "true");
    assert.equal(svg.getAttribute("focusable"), "false");
    assert.equal(svg.hasAttribute("role"), false);
    assert.equal(svg.getAttribute("class"), "fixture");
    assert.equal(
      svg.querySelectorAll(
        "image, animate, animateMotion, animateTransform, filter, script, foreignObject, use",
      ).length,
      0,
    );
  }
  assert.equal(doc.querySelectorAll("svg").length, 2);
});

test("Vox mascot gradient definitions are unique across instances and referenced locally", () => {
  const doc = renderMascots(24, 72, 88);
  const ids = [...doc.querySelectorAll("[id]")].map((node) => node.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const svg of doc.querySelectorAll("svg")) {
    const localIds = new Set(
      [...svg.querySelectorAll("[id]")].map((node) => node.id),
    );
    assert.ok(localIds.size > 0);
    for (const element of svg.querySelectorAll("[fill], [stroke]")) {
      for (const attr of ["fill", "stroke"]) {
        const value = element.getAttribute(attr);
        if (!value?.startsWith("url(")) continue;
        const referenced = /^url\(#([A-Za-z0-9_-]+)\)$/.exec(value)?.[1];
        assert.ok(referenced && localIds.has(referenced));
      }
    }
  }
});

test("optional accessible name identifies Vox without duplicating decorative announcements", () => {
  const markup = renderToStaticMarkup(
    createElement(VoxMascot, { label: "Вокс" }),
  );
  const svg = new JSDOM(markup).window.document.querySelector("svg")!;
  assert.equal(svg.getAttribute("role"), "img");
  assert.equal(svg.getAttribute("aria-label"), "Вокс");
  assert.equal(svg.hasAttribute("aria-hidden"), false);
  assert.equal(svg.getAttribute("width"), "88");
});
