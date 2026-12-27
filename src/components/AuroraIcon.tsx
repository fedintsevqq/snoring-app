import { useId } from "react";
import {
  Activity,
  AirVent,
  Bandage,
  BedDouble,
  BookOpen,
  Brain,
  Cigarette,
  CircleHelp,
  CloudFog,
  Coffee,
  Dumbbell,
  EyeOff,
  HeartPulse,
  History,
  House,
  Mic,
  Moon,
  Package,
  ScanFace,
  Settings,
  ShieldPlus,
  UtensilsCrossed,
  Waves,
  Wind,
  Wine,
  type LucideIcon,
} from "lucide-react";

// One Lucide-derived outline language. The two-tone Aurora tile belongs to the
// visual system, not the meaning of the control: labels/state remain textual.
const glyphs = {
  overview: [House, "cyan"],
  record: [Mic, "violet"],
  nights: [History, "cyan"],
  trends: [Activity, "cyan"],
  settings: [Settings, "violet"],
  journal: [BookOpen, "violet"],
  alcohol: [Wine, "violet"],
  caffeine: [Coffee, "cyan"],
  lateMeal: [UtensilsCrossed, "violet"],
  congestion: [CloudFog, "cyan"],
  nicotine: [Cigarette, "cyan"],
  eveningExercise: [Dumbbell, "violet"],
  witnessedBreathingPause: [Waves, "cyan"],
  gaspingOrChoking: [Wind, "cyan"],
  daytimeSleepiness: [EyeOff, "violet"],
  morningHeadache: [Brain, "violet"],
  nasal_aid: [AirVent, "cyan"],
  dental_appliance: [ShieldPlus, "cyan"],
  chin_strap: [Bandage, "violet"],
  pap_device: [ScanFace, "cyan"],
  positional_aid: [BedDouble, "violet"],
  other: [Package, "violet"],
  vitals: [HeartPulse, "cyan"],
  sleep: [Moon, "violet"],
  unknown: [CircleHelp, "violet"],
} as const satisfies Record<string, readonly [LucideIcon, "cyan" | "violet"]>;

export type AuroraGlyph = keyof typeof glyphs;
export type AuroraNavGlyph =
  "overview" | "record" | "nights" | "trends" | "journal" | "settings";

export function auroraGlyphForFactor(factor: string): AuroraGlyph {
  return Object.prototype.hasOwnProperty.call(glyphs, factor)
    ? (factor as AuroraGlyph)
    : "unknown";
}

/** Decorative SVG, always placed next to a visible label. */
export function AuroraIcon({
  glyph,
  variant = "navigation",
  className = "",
}: {
  glyph: AuroraGlyph;
  variant?: "navigation" | "factor";
  className?: string;
}) {
  const [Glyph, tone] = glyphs[glyph];
  const size = variant === "factor" ? 28 : 30;
  return (
    <svg
      className={`aurora-icon aurora-icon--${variant} ${className}`.trim()}
      width={size}
      height={size}
      viewBox="0 0 32 32"
      aria-hidden="true"
      focusable="false"
      data-aurora-glyph={glyph}
      data-aurora-tone={tone}
    >
      <rect
        className="aurora-tile"
        x="1"
        y="1"
        width="30"
        height="30"
        rx="8"
        strokeWidth="1"
      />
      <path
        className="aurora-rim"
        d="M5.5 9.5V9A4.5 4.5 0 0 1 10 4.5h2.5"
        fill="none"
        strokeWidth="1.3"
        strokeLinecap="round"
      />
      <Glyph
        className="aurora-glyph"
        x={5}
        y={5}
        size={22}
        strokeWidth={1.9}
        aria-hidden="true"
        focusable="false"
      />
    </svg>
  );
}

/** Simplified crescent-and-wave mark for tiny in-app brand placements. */
export function AuroraBrandMark() {
  const moonId = useId();
  const waveId = useId();
  return (
    <svg
      className="aurora-brand-crest"
      width="32"
      height="32"
      viewBox="32 24 208 208"
      aria-hidden="true"
      focusable="false"
    >
      {/* Same master crest as the Aurora application icon, no gloss/stars at this size. */}
      <defs>
        <linearGradient id={moonId} x1="0" y1="0" x2="0.8" y2="1">
          <stop offset="0" stopColor="#B8F4FF" />
          <stop offset="0.55" stopColor="#43C9EC" />
          <stop offset="1" stopColor="#A995FF" />
        </linearGradient>
        <linearGradient id={waveId}>
          <stop offset="0" stopColor="#B4F7FF" />
          <stop offset="1" stopColor="#CEB6FF" />
        </linearGradient>
      </defs>
      <path
        className="aurora-crest-moon"
        fill={`url(#${moonId})`}
        d="M147 39C94 37 48 77 48 131C48 184 90 221 143 216C174 213 199 196 215 174C188 195 157 194 134 181C99 161 83 126 100 90C109 68 125 50 147 39Z"
      />
      <path
        className="aurora-crest-wave"
        d="M103 130C111 128 117 115 126 116C137 117 141 148 151 148C164 148 168 104 181 104C193 104 197 132 208 132C215 132 219 126 222 126"
        fill="none"
        stroke={`url(#${waveId})`}
        strokeWidth="9"
        strokeLinecap="round"
      />
    </svg>
  );
}
