import { type PlacementTarget, siteLabel } from "@hydrocore/shared";
import { useId } from "react";
import { useLocations, usePlants, useSystems, useVessels } from "../api/queries";
import { strings } from "../strings";

type Props = { value: PlacementTarget | null; onChange: (t: PlacementTarget | null) => void; label?: string };

const enc = (t: PlacementTarget | null) => (t ? `${t.type}:${t.id}` : "");
const dec = (v: string): PlacementTarget | null => {
  if (!v) return null;
  const [type, id] = v.split(":") as ["site" | "vessel", string];
  return { type, id };
};

/**
 * "Not placed yet", then one group per system ("Room · System") with its active spots in plain words,
 * then the room's active vessels. A taken grid spot names its plant and can't be picked
 * (one net pot, one plant) unless it's the current value.
 */
export function PlacePicker({ value, onChange, label = strings.plants.where }: Props) {
  const id = useId();
  const locations = useLocations();
  const systems = useSystems();
  const vessels = useVessels();
  const plants = usePlants();
  const names = new Map<string, string[]>();
  for (const p of plants.data ?? []) if (p.placement?.type === "site") names.set(p.placement.site_id, [...(names.get(p.placement.site_id) ?? []), p.name]);
  const current = enc(value);

  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <select id={id} value={current} onChange={(e) => onChange(dec(e.target.value))}>
        <option value="">{strings.plants.notPlaced}</option>
        {locations.data?.flatMap((l) => {
          const roomVessels = vessels.data?.filter((v) => v.location_id === l.id && v.status === "active") ?? [];
          const groups = (systems.data ?? [])
            .filter((s) => s.location_id === l.id && s.status !== "retired")
            .map((s) => (
              <optgroup key={s.id} label={`${l.name} · ${s.name}`}>
                {s.sites
                  .filter((x) => x.status === "active")
                  .map((x) => {
                    const here = names.get(x.id) ?? [];
                    const spot = siteLabel(s.layout, x.site_key) || s.name;
                    const taken = s.layout.type === "grid" && here.length > 0 && current !== `site:${x.id}`;
                    return (
                      <option key={x.id} value={`site:${x.id}`} disabled={taken}>
                        {here.length ? `${spot} — ${here.join(", ")}` : spot}
                      </option>
                    );
                  })}
              </optgroup>
            ));
          if (roomVessels.length)
            groups.push(
              <optgroup key={`${l.id}:vessels`} label={`${l.name} · ${strings.places.vessels}`}>
                {roomVessels.map((v) => (
                  <option key={v.id} value={`vessel:${v.id}`}>
                    {v.name}
                  </option>
                ))}
              </optgroup>,
            );
          return groups;
        })}
      </select>
    </div>
  );
}
