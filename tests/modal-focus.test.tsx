import assert from "node:assert/strict";
import { after, test } from "node:test";
import React from "react";
import { JSDOM } from "jsdom";

const dom = new JSDOM(
  "<!doctype html><html><head></head><body></body></html>",
  { pretendToBeVisual: true, url: "https://modal.test/" },
);
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  HTMLElement: dom.window.HTMLElement,
  Node: dom.window.Node,
  Event: dom.window.Event,
  getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
  IS_REACT_ACT_ENVIRONMENT: true,
});

test("Escape closes only the topmost modal when dialogs are nested", async () => {
  const { render, screen } = await import("@testing-library/react");
  const { isTopmostModalEscape, useModalFocus } =
    await import("../src/app/modal-focus");
  function NestedDialogs() {
    const outerRef = useModalFocus<HTMLElement>();
    const innerRef = useModalFocus<HTMLElement>();
    return (
      <section
        ref={outerRef}
        role="dialog"
        aria-modal="true"
        aria-label="outer"
      >
        <button>Outer action</button>
        <section
          ref={innerRef}
          role="dialog"
          aria-modal="true"
          aria-label="inner"
        >
          <button>Inner action</button>
        </section>
      </section>
    );
  }
  const view = render(<NestedDialogs />);
  try {
    const outer = screen.getByRole("dialog", { name: "outer" });
    const inner = screen.getByRole("dialog", { name: "inner" });
    screen.getByRole("button", { name: "Inner action" }).focus();
    const event = new dom.window.KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
    });
    assert.equal(
      isTopmostModalEscape(event, outer),
      false,
      "an outer dialog must not handle Escape while a nested dialog is active",
    );
    assert.equal(
      isTopmostModalEscape(event, inner),
      true,
      "the topmost nested dialog should handle Escape",
    );
  } finally {
    view.unmount();
  }
});

test("Escape follows the focused modal even if a background modal comes later in the DOM", async () => {
  const { render, screen } = await import("@testing-library/react");
  const { isTopmostModalEscape } = await import("../src/app/modal-focus");
  const view = render(
    <>
      <section role="dialog" aria-modal="true" aria-label="front modal">
        <button>Front action</button>
      </section>
      <section role="dialog" aria-modal="true" aria-label="background modal">
        <button>Background action</button>
      </section>
    </>,
  );
  try {
    const front = screen.getByRole("dialog", { name: "front modal" });
    const background = screen.getByRole("dialog", {
      name: "background modal",
    });
    screen.getByRole("button", { name: "Front action" }).focus();
    const event = new dom.window.KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
    });
    assert.equal(
      isTopmostModalEscape(event, front),
      true,
      "the modal owning focus should handle Escape even when a higher z-index overlay appears earlier in the DOM",
    );
    assert.equal(isTopmostModalEscape(event, background), false);
  } finally {
    view.unmount();
  }
});

test("Tab navigation in stacked modals is trapped only by the topmost modal", async () => {
  const { render, screen, fireEvent, within } =
    await import("@testing-library/react");
  const { useModalFocus } = await import("../src/app/modal-focus");
  function Modal({ name }: { name: string }) {
    const dialogRef = useModalFocus<HTMLElement>();
    return (
      <section
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={name}
      >
        <button>{name} close</button>
        <button>{name} next</button>
      </section>
    );
  }
  const view = render(
    <>
      <Modal name="outer" />
      <Modal name="inner" />
    </>,
  );
  try {
    const inner = screen.getByRole("dialog", { name: "inner" });
    assert.equal(
      inner.contains(document.activeElement),
      true,
      "the latest dialog should own initial focus",
    );
    within(inner).getByRole("button", { name: "inner close" }).focus();
    assert.equal(
      fireEvent.keyDown(document, { key: "Tab" }),
      true,
      "an outer modal must not cancel Tab while focus is inside the top modal",
    );
  } finally {
    view.unmount();
  }
});

after(() => dom.window.close());

test("collapsed disclosure is skipped by modal tab trap and preserves draft", async () => {
  const { render, screen, fireEvent } = await import("@testing-library/react");
  const { useModalFocus } = await import("../src/app/modal-focus");
  const { Disclosure } = await import("../src/components/Disclosure");
  function Dialog() {
    const ref = useModalFocus<HTMLElement>();
    return (
      <section ref={ref} role="dialog" aria-modal="true">
        <button>First</button>
        <Disclosure title="More">
          <input aria-label="Draft" />
        </Disclosure>
      </section>
    );
  }
  const view = render(<Dialog />);
  try {
    const first = screen.getByRole("button", { name: "First" });
    const toggle = screen.getByRole("button", { name: "More" });
    assert.equal(toggle.getAttribute("aria-expanded"), "false");
    assert.equal(screen.queryByRole("textbox"), null);
    fireEvent.click(toggle);
    const input = screen.getByRole("textbox", {
      name: "Draft",
    }) as HTMLInputElement;
    fireEvent.change(input, { target: { value: "unsaved draft" } });
    input.focus();
    assert.equal(fireEvent.keyDown(document, { key: "Tab" }), false);
    assert.equal(document.activeElement, first);
    fireEvent.click(toggle);
    assert.equal(toggle.getAttribute("aria-expanded"), "false");
    assert.equal(screen.queryByRole("textbox"), null);
    toggle.focus();
    assert.equal(fireEvent.keyDown(document, { key: "Tab" }), false);
    assert.equal(document.activeElement, first);
    fireEvent.click(toggle);
    assert.equal(
      (screen.getByRole("textbox", { name: "Draft" }) as HTMLInputElement)
        .value,
      "unsaved draft",
    );
  } finally {
    view.unmount();
  }
});

test("focus trap skips CSS-hidden and disabled fields and restores escaped focus", async () => {
  const { render, screen, fireEvent } = await import("@testing-library/react");
  const { isTopmostModalEscape, useModalFocus } =
    await import("../src/app/modal-focus");
  function Dialog() {
    const ref = useModalFocus<HTMLElement>();
    return (
      <section ref={ref} role="dialog" aria-modal="true" aria-label="modal">
        <button>First</button>
        <button style={{ display: "none" }} data-initial-focus>
          Hidden target
        </button>
        <input type="hidden" />
        <fieldset disabled>
          <input aria-label="Disabled inside fieldset" />
        </fieldset>
        <button tabIndex={-1}>Negative tabindex</button>
        <button>Last</button>
        <div style={{ visibility: "hidden" }}>
          <input aria-label="Hidden ancestor" />
        </div>
      </section>
    );
  }
  const view = render(
    <>
      <button>Outside</button>
      <Dialog />
    </>,
  );
  try {
    const dialog = screen.getByRole("dialog");
    const first = screen.getByRole("button", { name: "First" });
    const last = screen.getByRole("button", { name: "Last" });
    assert.equal(document.activeElement, first);
    first.focus();
    assert.equal(
      fireEvent.keyDown(document, { key: "Tab", shiftKey: true }),
      false,
    );
    assert.equal(document.activeElement, last);
    assert.equal(fireEvent.keyDown(document, { key: "Tab" }), false);
    assert.equal(document.activeElement, first);
    const outside = screen.getByRole("button", {
      name: "Outside",
      hidden: true,
    });
    assert.equal(outside.hasAttribute("inert"), true);
    outside.focus();
    assert.equal(document.activeElement, first);
    assert.equal(fireEvent.keyDown(document, { key: "Tab" }), true);
    assert.equal(
      isTopmostModalEscape(
        new dom.window.KeyboardEvent("keydown", {
          key: "Escape",
          isComposing: true,
        }),
        dialog,
      ),
      false,
    );
    const handled = new dom.window.KeyboardEvent("keydown", {
      key: "Escape",
      cancelable: true,
    });
    handled.preventDefault();
    assert.equal(isTopmostModalEscape(handled, dialog), false);
    outside.focus();
    assert.equal(
      isTopmostModalEscape(
        new dom.window.KeyboardEvent("keydown", { key: "Escape" }),
        dialog,
      ),
      true,
    );
  } finally {
    view.unmount();
  }
});

test("dismissing a background modal preserves the foreground focus", async () => {
  const { render, screen } = await import("@testing-library/react");
  const { useModalFocus } = await import("../src/app/modal-focus");
  function Modal({ name }: { name: string }) {
    const ref = useModalFocus<HTMLElement>();
    return (
      <section ref={ref} role="dialog" aria-modal="true" aria-label={name}>
        <button>{name} action</button>
      </section>
    );
  }
  function Stack({ outer }: { outer: boolean }) {
    return (
      <>
        <button>Outside</button>
        {outer && <Modal key="outer" name="outer" />}
        <Modal key="inner" name="inner" />
      </>
    );
  }
  const view = render(<Stack outer />);
  try {
    const foreground = screen.getByRole("button", { name: "inner action" });
    assert.equal(document.activeElement, foreground);
    view.rerender(<Stack outer={false} />);
    assert.equal(document.activeElement, foreground);
  } finally {
    view.unmount();
  }
});

test("nested dialog inerts only siblings and restores outer and background on close", async () => {
  const { render, screen } = await import("@testing-library/react");
  const { useModalFocus } = await import("../src/app/modal-focus");
  function Inner() {
    const ref = useModalFocus<HTMLElement>();
    return (
      <section ref={ref} role="dialog" aria-modal="true">
        <button>Inner</button>
      </section>
    );
  }
  function Outer({ nested }: { nested: boolean }) {
    const ref = useModalFocus<HTMLElement>();
    return (
      <section ref={ref} role="dialog" aria-modal="true">
        <button>Outer</button>
        {nested && <Inner />}
      </section>
    );
  }
  function App({ open, nested }: { open: boolean; nested: boolean }) {
    return (
      <>
        <button>Background</button>
        <button inert>Already inert</button>
        {open && <Outer nested={nested} />}
      </>
    );
  }
  const view = render(<App open nested />);
  try {
    const background = screen.getByText("Background");
    const already = screen.getByText("Already inert");
    const outer = screen.getByText("Outer");
    const inner = screen.getByText("Inner");
    assert.equal(background.hasAttribute("inert"), true);
    assert.equal(outer.hasAttribute("inert"), true);
    assert.equal(inner.closest("[inert]"), null);
    assert.equal(document.activeElement, inner);
    outer.focus();
    assert.equal(document.activeElement, inner);
    view.rerender(<App open nested={false} />);
    assert.equal(background.hasAttribute("inert"), true);
    assert.equal(outer.hasAttribute("inert"), false);
    assert.equal(document.activeElement, outer);
    view.rerender(<App open={false} nested={false} />);
    assert.equal(background.hasAttribute("inert"), false);
    assert.equal(already.hasAttribute("inert"), true);
  } finally {
    view.unmount();
  }
});

test("native iOS marks only isolated sibling branches for an opaque keyboard background; nested modal stays visible", async () => {
  const { render, waitFor } = await import("@testing-library/react");
  const { useModalFocus } = await import("../src/app/modal-focus");
  const descriptor = Object.getOwnPropertyDescriptor(
    window.navigator,
    "userAgent",
  );
  Object.defineProperty(window.navigator, "userAgent", {
    configurable: true,
    value: "Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X)",
  });
  function Dialog({ nested }: { nested: boolean }) {
    const ref = useModalFocus<HTMLElement>();
    return (
      <div className="modal-backdrop">
        <section
          ref={ref}
          aria-modal="true"
          role="dialog"
          className="journal-modal"
        >
          <button data-testid="first">First</button>
          {nested && <Child />}
        </section>
      </div>
    );
  }
  function Child() {
    const ref = useModalFocus<HTMLElement>();
    return (
      <section ref={ref} aria-modal="true" role="dialog" data-testid="child">
        <input aria-label="Focused time" />
      </section>
    );
  }
  function App({ nested, added }: { nested: boolean; added: boolean }) {
    return (
      <div className="native-mobile">
        <main data-testid="background" data-native-modal-background="previous">
          Background notes
        </main>
        <nav data-testid="nav">Tabs</nav>
        {added && <aside data-testid="new">New notice</aside>}
        <Dialog nested={nested} />
      </div>
    );
  }
  const view = render(<App nested={false} added={false} />);
  const background = view.getByTestId("background");
  try {
    assert.equal(
      background.getAttribute("data-native-modal-background"),
      "true",
    );
    assert.equal(
      view.getByTestId("nav").getAttribute("data-native-modal-background"),
      "true",
    );
    assert.equal(
      view.getByTestId("first").getAttribute("data-native-modal-background"),
      null,
    );
    view.rerender(<App nested added />);
    await waitFor(() => {
      assert.equal(
        view.getByTestId("new").getAttribute("data-native-modal-background"),
        "true",
      );
      assert.equal(
        view.getByTestId("first").getAttribute("data-native-modal-background"),
        "true",
      );
      assert.equal(
        view.getByTestId("child").getAttribute("data-native-modal-background"),
        null,
      );
      assert.equal(
        view
          .getByTestId("child")
          .closest('[data-native-modal-background="true"]'),
        null,
      );
    });
    assert.equal(
      document.body.getAttribute("data-native-modal-background"),
      null,
    );
    view.rerender(<App nested={false} added />);
    await waitFor(() =>
      assert.equal(
        view.getByTestId("first").getAttribute("data-native-modal-background"),
        null,
      ),
    );
  } finally {
    view.unmount();
    if (descriptor)
      Object.defineProperty(window.navigator, "userAgent", descriptor);
    else Reflect.deleteProperty(window.navigator, "userAgent");
  }
  assert.equal(
    background.getAttribute("data-native-modal-background"),
    "previous",
  );
});
