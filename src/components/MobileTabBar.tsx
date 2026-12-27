"use client";
import { AuroraIcon } from "./AuroraIcon";
export type MobilePage =
  "overview" | "record" | "nights" | "trends" | "journal" | "settings";
const tabs = [
  { id: "overview", label: "Сегодня", shortLabel: "День" },
  { id: "record", label: "Запись", shortLabel: "Зап." },
  { id: "nights", label: "История", shortLabel: "Ночи" },
  { id: "trends", label: "Динамика", shortLabel: "Тренд" },
  { id: "settings", label: "Настройки", shortLabel: "Настр." },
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
      {tabs.map(({ id, label, shortLabel }) => (
        <button
          type="button"
          className={`mobile-glass-tab ${active === id ? "is-active" : ""}`}
          key={id}
          aria-label={label}
          aria-current={active === id ? "page" : undefined}
          data-label-width={
            id === "trends" || id === "settings" ? "long" : "regular"
          }
          onClick={() => onNavigate(id)}
        >
          <AuroraIcon glyph={id} />
          <span className="mobile-tab-label-full" aria-hidden="true">
            {label}
          </span>
          <span className="mobile-tab-label-short" aria-hidden="true">
            {shortLabel}
          </span>
        </button>
      ))}
    </nav>
  );
}
