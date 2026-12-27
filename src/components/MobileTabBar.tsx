"use client";
import { AuroraIcon } from "./AuroraIcon";
export type MobilePage =
  "overview" | "record" | "nights" | "trends" | "journal" | "settings";
const tabs = [
  { id: "overview", label: "Сегодня" },
  { id: "record", label: "Запись" },
  { id: "nights", label: "История" },
  { id: "trends", label: "Динамика" },
  { id: "settings", label: "Настройки" },
] as const;
export function MobileTabBar({
  page,
  onNavigate,
}: {
  page: MobilePage;
  onNavigate: (page: MobilePage) => void;
}) {
  const active = page === "journal" ? "nights" : page;
  return (
    <nav
      className="mobile-glass-tabs"
      aria-label="Основная мобильная навигация"
    >
      {tabs.map(({ id, label }) => (
        <button
          type="button"
          className={`mobile-glass-tab ${active === id ? "is-active" : ""}`}
          key={id}
          aria-current={active === id ? "page" : undefined}
          onClick={() => onNavigate(id)}
        >
          <AuroraIcon glyph={id} />
          <span>{label}</span>
        </button>
      ))}
    </nav>
  );
}
