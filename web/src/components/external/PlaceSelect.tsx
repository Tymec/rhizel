import { EXT_METRIC_INFO, type ExtMetric, type ExtTargetType } from "@rhizel/shared";
import { useId } from "react";
import { useAreas } from "../../api/areaQueries";
import { useEquipment } from "../../api/gearQueries";
import { useLocations, usePlants, useSystems, useVessels } from "../../api/queries";
import { strings } from "../../strings";

const R = strings.external.reading;

export type Place = { type: ExtTargetType; id: string; name: string };

/**
 * "Where": a grouped list of the things a metric can be read on (areas, systems, vessels, plants; or equipment for
 * probe, watts and on/off). The value is "type:id".
 */
export function PlaceSelect({
  metric,
  value,
  onChange,
}: {
  metric: ExtMetric | null;
  value: Place | null;
  onChange: (p: Place | null) => void;
}) {
  const id = useId();
  const targets: readonly ExtTargetType[] = metric ? EXT_METRIC_INFO[metric].targets : [];
  const want = (t: ExtTargetType) => targets.includes(t);
  const rooms = useLocations();
  const areas = useAreas(undefined, want("area"));
  const systems = useSystems();
  const vessels = useVessels();
  const plants = usePlants({}, want("plant"));
  const equipment = useEquipment({}, want("equipment"));
  const roomName = (lid: string) => rooms.data?.find((r) => r.id === lid)?.name;
  const groups: { type: ExtTargetType; items: Place[] }[] = [
    {
      type: "area",
      items: (areas.data ?? []).map((a) => ({
        type: "area",
        id: a.id,
        name: roomName(a.location_id) ? `${a.name} · ${roomName(a.location_id)}` : a.name,
      })),
    },
    {
      type: "system",
      items: (systems.data ?? [])
        .filter((s) => s.status !== "retired")
        .map((s) => ({ type: "system", id: s.id, name: s.name })),
    },
    {
      type: "vessel",
      items: (vessels.data ?? [])
        .filter((v) => v.status === "active")
        .map((v) => ({ type: "vessel", id: v.id, name: v.name })),
    },
    { type: "plant", items: (plants.data ?? []).map((p) => ({ type: "plant", id: p.id, name: p.name })) },
    {
      type: "equipment",
      items: (equipment.data ?? [])
        .filter((e) => e.status !== "retired")
        .map((e) => ({ type: "equipment", id: e.id, name: e.name })),
    },
  ];
  const shown = groups.filter((g) => want(g.type));
  const all = shown.flatMap((g) => g.items);
  const current = value ? `${value.type}:${value.id}` : "";
  return (
    <div className="field">
      <label htmlFor={id} className="field-req">
        {R.where}
      </label>
      <select
        id={id}
        value={current}
        disabled={metric === null}
        onChange={(e) => {
          const hit = all.find((p) => `${p.type}:${p.id}` === e.target.value);
          onChange(hit ?? null);
        }}
      >
        <option value="">{R.wherePlaceholder}</option>
        {/* A place that is gone from the lists (or not loaded yet) keeps showing. */}
        {value && !all.some((p) => p.type === value.type && p.id === value.id) && (
          <option value={current}>{value.name}</option>
        )}
        {shown.map(
          (g) =>
            g.items.length > 0 && (
              <optgroup key={g.type} label={R.groups[g.type]}>
                {g.items.map((p) => (
                  <option key={`${p.type}:${p.id}`} value={`${p.type}:${p.id}`}>
                    {p.name}
                  </option>
                ))}
              </optgroup>
            ),
        )}
      </select>
      <small className="muted">{R.pickPlaceHint}</small>
    </div>
  );
}
