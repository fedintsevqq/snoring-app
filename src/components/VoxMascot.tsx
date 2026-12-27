type VoxMascotProps = {
  size?: number;
  className?: string;
  label?: string;
};

/** A calm, original vector companion. Intentionally still for nighttime use. */
export function VoxMascot({ size = 88, className, label }: VoxMascotProps) {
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
      <circle cx="48" cy="48" r="44" fill="#1C2338" />
      <circle cx="48" cy="48" r="43.5" stroke="#A99BF7" strokeOpacity=".38" />
      {/* Crescent antenna */}
      <path
        d="M48 30V20"
        stroke="#A99BF7"
        strokeWidth="3"
        strokeLinecap="round"
      />
      <path d="M54 10a8 8 0 1 0 8 10 8 8 0 0 1-8-10Z" fill="#D8CFFF" />
      {/* Rounded shell and ears */}
      <rect x="12" y="42" width="10" height="24" rx="5" fill="#655F9A" />
      <rect x="74" y="42" width="10" height="24" rx="5" fill="#655F9A" />
      <rect x="20" y="29" width="56" height="49" rx="21" fill="#A99BF7" />
      <rect x="23" y="32" width="50" height="43" rx="18" fill="#333853" />
      <rect x="28" y="39" width="40" height="30" rx="12" fill="#131C30" />
      {/* Sleepy eyes and a gentle smile */}
      <path
        d="M34 51q5 5 10 0M52 51q5 5 10 0"
        stroke="#91E4F1"
        strokeWidth="3.5"
        strokeLinecap="round"
      />
      <path
        d="M44 60q4 4 8 0"
        stroke="#D8CFFF"
        strokeWidth="2.5"
        strokeLinecap="round"
      />
      {/* Quiet audio wave */}
      <path
        d="M40 84v-3m8 6v-8m8 5v-3"
        stroke="#91E4F1"
        strokeWidth="2.5"
        strokeLinecap="round"
      />
    </svg>
  );
}
