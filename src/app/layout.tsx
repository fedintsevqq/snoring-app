import type { Metadata, Viewport } from "next";
import "./globals.css";
import "./theme.css";
import "./snore-detection.css";
import "./sleep-tools.css";
import "./vox-assistant.css";
import "./sleep-schedule-dial.css";
import "./alarm-choice-controls.css";
import "./unified-vitals-timeline.css";
import "./personal-trend-evidence.css";
import "./clinician-report.css";
import "./security-tools.css";
import "./feedback-tools.css";
import "./aurora-icons.css";

export const viewport: Viewport = { themeColor: "#080b14" };

export const metadata: Metadata = {
  title: "ХрапаНет — xrapa.net",
  description:
    "Личный дневник ночных записей с экспериментальными локальными отметками предполагаемого храпа. Аудио и отметки остаются на устройстве; это не медицинская оценка.",
  applicationName: "ХрапаНет",
  openGraph: {
    title: "ХрапаНет — xrapa.net",
    description:
      "Приватный дневник сна: записи остаются только на вашем устройстве.",
    type: "website",
  },
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="ru">
      <body>{children}</body>
    </html>
  );
}
