"use client";

import { useId, useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";

/** Controls remain mounted after the first opening, so closing a section
 * does not discard unsaved drafts. Hidden content is excluded from tab order. */
export function Disclosure({
  title,
  children,
  defaultOpen = false,
  forceOpen = false,
}: {
  title: string;
  children: ReactNode;
  defaultOpen?: boolean;
  forceOpen?: boolean;
}) {
  const panelId = useId();
  const [expanded, setOpen] = useState(defaultOpen);
  const open = expanded || forceOpen;
  const [opened, setOpened] = useState(defaultOpen);
  return (
    <section className="cardio-disclosure">
      <button
        type="button"
        className="cardio-disclosure-toggle"
        aria-expanded={open}
        aria-disabled={forceOpen || undefined}
        aria-controls={panelId}
        onClick={() => {
          if (forceOpen) return;
          if (!open) setOpened(true);
          setOpen(!open);
        }}
      >
        <span>{title}</span>
        <ChevronDown size={18} aria-hidden="true" />
      </button>
      <div id={panelId} hidden={!open} className="cardio-disclosure-panel">
        {(opened || forceOpen) && children}
      </div>
    </section>
  );
}
