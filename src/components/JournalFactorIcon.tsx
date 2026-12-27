import {
  Activity,
  AirVent,
  Bandage,
  BedDouble,
  Brain,
  Cigarette,
  Coffee,
  Dumbbell,
  EyeOff,
  HeartPulse,
  Moon,
  Package,
  ScanFace,
  ShieldPlus,
  UtensilsCrossed,
  Waves,
  Wind,
  Wine,
  type LucideIcon,
} from "lucide-react";
const icons: Record<string, LucideIcon> = {
  alcohol: Wine,
  caffeine: Coffee,
  lateMeal: UtensilsCrossed,
  congestion: CloudIcon(),
  nicotine: Cigarette,
  eveningExercise: Dumbbell,
  witnessedBreathingPause: Waves,
  gaspingOrChoking: Wind,
  daytimeSleepiness: EyeOff,
  morningHeadache: Brain,
  nasal_aid: AirVent,
  dental_appliance: ShieldPlus,
  chin_strap: Bandage,
  pap_device: ScanFace,
  positional_aid: BedDouble,
  other: Package,
  vitals: HeartPulse,
  sleep: Moon,
};
function CloudIcon() {
  return Wind;
}
export function JournalFactorIcon({ factor }: { factor: string }) {
  const Icon = icons[factor] ?? Activity;
  return (
    <Icon
      aria-hidden="true"
      className="journal-factor-icon"
      size={19}
      strokeWidth={1.75}
    />
  );
}
