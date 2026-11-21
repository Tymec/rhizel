import type { PlantIconName } from "@hydrocore/shared";
import { PlantGlyph } from "./icons";

type Props = { icon: PlantIconName; photoUrl?: string | null; size?: 46 | 72; dot?: boolean; label: string };

/** The plant's latest photo, else its species' type icon on a soft tile (UI design §3.4). */
export function PlantIcon({ icon, photoUrl, size = 46, dot = false, label }: Props) {
  return (
    <span className={`plant-icon plant-icon-${size}`}>
      {photoUrl ? (
        <img src={photoUrl} alt={label} loading="lazy" />
      ) : (
        <span role="img" aria-label={label} className="plant-icon-glyph">
          <PlantGlyph name={icon} size={size === 72 ? 40 : 26} />
        </span>
      )}
      {dot && <span className="plant-icon-dot" aria-hidden="true" />}
    </span>
  );
}
