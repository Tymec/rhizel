import { strings } from "../../strings";
import type { RoomThings } from "./reach";

const S = strings.gear.equipment;

/**
 * Lights only: which of the things it reaches sit beside it, not under it. Offers the reached systems and vessels
 * (in room order), plus any plant already tagged.
 */
export function BesidePicker({
  things,
  reached,
  beside,
  onChange,
}: {
  things: RoomThings;
  reached: Set<string>;
  beside: string[];
  onChange: (beside: string[]) => void;
}) {
  const options = [...things.systems, ...things.vessels, ...things.plants.filter((p) => beside.includes(p.key))].filter(
    (t) => reached.has(t.key),
  );
  return (
    <fieldset className="field gear-checks">
      <legend className="field-label">{S.beside}</legend>
      {options.length === 0 && <p className="muted small">{S.besideNone}</p>}
      {options.map((t) => (
        <label key={t.key} className="gear-check">
          <input
            type="checkbox"
            checked={beside.includes(t.key)}
            onChange={(e) => onChange(e.target.checked ? [...beside, t.key] : beside.filter((x) => x !== t.key))}
          />
          <span>{t.name}</span>
        </label>
      ))}
    </fieldset>
  );
}
