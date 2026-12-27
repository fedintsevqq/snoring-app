import { AuroraIcon, auroraGlyphForFactor } from "./AuroraIcon";

export function JournalFactorIcon({ factor }: { factor: string }) {
  return (
    <AuroraIcon
      glyph={auroraGlyphForFactor(factor)}
      variant="factor"
      className="journal-factor-icon"
    />
  );
}
