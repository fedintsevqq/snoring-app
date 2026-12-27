"use client";
import {
  House,
  AudioLines,
  History,
  ChartNoAxesCombined,
  Settings2,
} from "lucide-react";
export type MobilePage =
  "overview" | "record" | "nights" | "trends" | "journal" | "settings";
const tabs = [
  { id: "overview", label: "Сегодня", icon: House },
  { id: "record", label: "Запись", icon: AudioLines },
  { id: "nights", label: "История", icon: History },
  { id: "trends", label: "Динамика", icon: ChartNoAxesCombined },
  { id: "settings", label: "Настройки", icon: Settings2 },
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
      {tabs.map(({ id, label, icon: Icon }) => (
        <button
          type="button"
          className={`mobile-glass-tab ${active === id ? "is-active" : ""}`}
          key={id}
          aria-current={active === id ? "page" : undefined}
          onClick={() => onNavigate(id)}
        >
          <Icon
            aria-hidden="true"
            size={22}
            strokeWidth={active === id ? 2.3 : 1.75}
          />
          <span>{label}</span>
        </button>
      ))}
    </nav>
  );
}
