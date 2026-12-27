import { useId } from "react";

type VoxMascotProps = {
  size?: number;
  className?: string;
  label?: string;
};

/** A quiet, original glass companion; no animated or externally loaded assets. */
export function VoxMascot({ size = 88, className, label }: VoxMascotProps) {
  const id = `vox-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const fill = (name: string) => `url(#${id}-${name})`;
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 96 96"
      width={size}
      height={size}
      className={className}
      fill="none"
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      focusable="false"
    >
      <defs>
        <radialGradient id={`${id}-aura`} cx=".36" cy=".24" r=".84">
          <stop stopColor="#18375D" />
          <stop offset=".58" stopColor="#172342" />
          <stop offset="1" stopColor="#11182F" />
        </radialGradient>
        <linearGradient id={`${id}-pearl`} x1=".16" y1="0" x2=".84" y2="1">
          <stop stopColor="#A0ECF4" />
          <stop offset=".31" stopColor="#D0CAFB" />
          <stop offset=".69" stopColor="#9C8BEF" />
          <stop offset="1" stopColor="#6658C1" />
        </linearGradient>
        <linearGradient id={`${id}-edge`} x1="0" y1="0" x2="1" y2="1">
          <stop stopColor="#E6F9FF" />
          <stop offset=".42" stopColor="#9CBEFA" />
          <stop offset="1" stopColor="#A28FE8" />
        </linearGradient>
        <linearGradient id={`${id}-visor`} x1=".22" y1="0" x2=".82" y2="1">
          <stop stopColor="#0C2440" />
          <stop offset=".55" stopColor="#101C36" />
          <stop offset="1" stopColor="#25234B" />
        </linearGradient>
        <linearGradient id={`${id}-pulse`} x1="0" y1=".2" x2="1" y2=".8">
          <stop stopColor="#8AE9F5" />
          <stop offset=".58" stopColor="#D1CEFF" />
          <stop offset="1" stopColor="#AA91F2" />
        </linearGradient>
        <radialGradient id={`${id}-bead`} cx=".28" cy=".22" r=".86">
          <stop stopColor="#ECF9FF" />
          <stop offset=".48" stopColor="#C4D0FC" />
          <stop offset="1" stopColor="#8470D4" />
        </radialGradient>
      </defs>
      {/* A dim aurora halo makes the silhouette at home in the night palette. */}
      <circle cx="48" cy="48" r="45" fill={fill("aura")} />
      <path
        d="M13 40C20 15 48 5 71 18"
        stroke="#5DBDDC"
        strokeOpacity=".38"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
      <path
        d="M84 55C82 78 59 91 39 85"
        stroke="#B1A2F1"
        strokeOpacity=".38"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
      {/* Small pearl antenna and curved shoulder silhouette. */}
      <path
        d="M48 13v13"
        stroke="#B7B6F9"
        strokeWidth="4.7"
        strokeLinecap="round"
      />
      <circle
        className="vox-antenna"
        cx="48"
        cy="12"
        r="5.1"
        fill={fill("bead")}
        stroke="#E1E9FF"
        strokeWidth=".6"
      />
      <path
        d="M29 87c1-10 10-17 19-17s18 7 19 17c-11 5-27 5-38 0Z"
        fill={fill("pearl")}
      />
      <path
        d="M38 81c3 2 6 3 10 3s7-1 10-3"
        stroke="#DED7FC"
        strokeOpacity=".65"
        strokeWidth="1.7"
        strokeLinecap="round"
      />
      {/* The head is a seamless, rounded pearl shell, not a box or a helmet. */}
      <path
        d="M16 40c-5 0-8 5-8 12s4 12 10 12l5-3V43Z"
        fill={fill("pearl")}
        stroke={fill("edge")}
        strokeWidth="1"
      />
      <path
        d="M80 40c5 0 8 5 8 12s-4 12-10 12l-5-3V43Z"
        fill={fill("pearl")}
        stroke={fill("edge")}
        strokeWidth="1"
      />
      <path
        d="M48 22c20 0 34 12 34 29 0 17-11 23-34 23s-34-6-34-23c0-17 14-29 34-29Z"
        fill={fill("pearl")}
        stroke={fill("edge")}
        strokeWidth="1.3"
      />
      <path
        d="M22 40c6-11 15-15 26-15 7 0 14 2 20 6"
        stroke="#F0FAFF"
        strokeOpacity=".58"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
      <path
        d="M48 34c19 0 29 4 29 17 0 13-9 18-29 18s-29-5-29-18c0-13 10-17 29-17Z"
        fill={fill("visor")}
        stroke="#C6C9F6"
        strokeWidth="1.6"
      />
      <path
        d="M25 42c8-5 15-6 23-6"
        stroke="#93E0F5"
        strokeOpacity=".24"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
      {/* Eyes are soft arcs; the tiny pulse is also Vox's smile. */}
      <path
        className="vox-eyes"
        d="M29 49q6-10 12 0m14 0q6-10 12 0"
        stroke="#A2EEFA"
        strokeWidth="3.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        className="vox-smile"
        d="M32 58c3 2 5 2 7 1l4-3 3 6 4-9 4 9 3-5c2 2 5 3 7 1"
        stroke={fill("pulse")}
        strokeWidth="2.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
