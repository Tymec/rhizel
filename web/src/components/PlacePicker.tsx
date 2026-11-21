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

/** "Not placed yet", then per room: active sites of live systems (in plain words, with occupant counts) and active vessels. */
export function PlacePicker({ value, onChange, label = strings.plants.where }: Props) {
  const id = useId();
  const locations = useLocations();
  const systems = useSystems();
  const vessels = useVessels();
  const plants = usePlants();
  const counts = new Map<string, number>();
  for (const p of plants.data ?? []) if (p.placement?.type === "site") counts.set(p.placement.site_id, (counts.get(p.placement.site_id) ?? 0) + 1);

  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <select id={id} value={enc(value)} onChange={(e) => onChange(dec(e.target.value))}>
        <option value="">{strings.plants.notPlaced}</option>
        {locations.data?.map((l) => (
          <optgroup key={l.id} label={l.name}>
            {systems.data
              ?.filter((s) => s.location_id === l.id && s.status !== "retired")
              .flatMap((s) =>
                s.sites
                  .filter((x) => x.status === "active")
                  .map((x) => {
                    const n = counts.get(x.id) ?? 0;
                    const parts = [s.name, siteLabel(s.layout, x.site_key), n ? strings.plants.occupants(n) : ""].filter(Boolean);
                    return (
                      <option key={x.id} value={`site:${x.id}`}>
                        {parts.join(" · ")}
                      </option>
                    );
                  }),
              )}
            {vessels.data
              ?.filter((v) => v.location_id === l.id && v.status === "active")
              .map((v) => (
                <option key={v.id} value={`vessel:${v.id}`}>
                  {v.name}
                </option>
              ))}
          </optgroup>
        ))}
      </select>
    </div>
  );
}
