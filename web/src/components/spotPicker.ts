import {
  type Location,
  type PlacementTarget,
  type PlantIconName,
  type PlantView,
  type SystemView,
  siteLabel,
  type VesselView,
} from "@hydrocore/shared";
import { strings } from "../strings";

export type Spot = {
  siteId: string;
  key: string;
  label: string;
  state: "free" | "taken" | "here";
  occupant?: { name: string; icon: PlantIconName };
};
export type Container = {
  kind: "system" | "vessel";
  id: string;
  name: string;
  /** Grid size; null when the container itself is the place (single layouts, vessels). */
  grid: { rows: number; cols: number } | null;
  spots: Spot[];
  summary: string;
  /** The place to send when there is no spot to pick; null for grids. */
  target: PlacementTarget | null;
};
export type PickerRoom = { id: string; name: string; containers: Container[] };

type Input = {
  locations: Location[];
  systems: SystemView[];
  vessels: VesselView[];
  plants: PlantView[];
  iconOf: (speciesId: string) => PlantIconName;
  current: PlacementTarget | null;
  /** Grid sites already promised to someone else in this flow (site id → name), e.g. earlier seedlings in the Graduate wizard. */
  reserved?: Record<string, string>;
};

/** Rooms → systems and vessels → spots, for the Move picker (UI design §11.7). One living plant per grid spot. */
export function buildPicker({
  locations,
  systems,
  vessels,
  plants,
  iconOf,
  current,
  reserved = {},
}: Input): PickerRoom[] {
  const living = plants.filter((p) => p.status === "alive");
  const onSite = new Map<string, PlantView>();
  const countBySystem = new Map<string, number>();
  for (const p of living) {
    if (p.placement?.type !== "site") continue;
    onSite.set(p.placement.site_id, p);
    countBySystem.set(p.placement.system_id, (countBySystem.get(p.placement.system_id) ?? 0) + 1);
  }
  const inVessel = (id: string) =>
    living.filter((p) => p.placement?.type === "vessel" && p.placement.vessel_id === id).length;
  const here = current?.type === "site" ? current.id : null;

  const systemContainer = (s: SystemView): Container => {
    const sites = s.sites.filter((x) => x.status === "active");
    if (s.layout.type !== "grid") {
      return {
        kind: "system",
        id: s.id,
        name: s.name,
        grid: null,
        spots: [],
        summary: strings.picker.plants(countBySystem.get(s.id) ?? 0),
        target: sites[0] ? { type: "site", id: sites[0].id } : null,
      };
    }
    const spots = sites.map((x): Spot => {
      const label = siteLabel(s.layout, x.site_key);
      const p = onSite.get(x.id);
      if (x.id === here)
        return {
          siteId: x.id,
          key: x.site_key,
          label,
          state: "here",
          ...(p && { occupant: { name: p.name, icon: iconOf(p.species.id) } }),
        };
      if (p)
        return {
          siteId: x.id,
          key: x.site_key,
          label,
          state: "taken",
          occupant: { name: p.name, icon: iconOf(p.species.id) },
        };
      const r = reserved[x.id];
      if (r) return { siteId: x.id, key: x.site_key, label, state: "taken", occupant: { name: r, icon: "seedling" } };
      return { siteId: x.id, key: x.site_key, label, state: "free" };
    });
    const free = spots.filter((x) => x.state === "free").length;
    return {
      kind: "system",
      id: s.id,
      name: s.name,
      grid: { rows: s.layout.rows, cols: s.layout.cols },
      spots,
      summary: free ? strings.picker.free(free) : strings.picker.full,
      target: null,
    };
  };

  return locations.map((l) => ({
    id: l.id,
    name: l.name,
    containers: [
      ...systems.filter((s) => s.location_id === l.id && s.status !== "retired").map(systemContainer),
      ...vessels
        .filter((v) => v.location_id === l.id && v.status === "active")
        .map(
          (v): Container => ({
            kind: "vessel",
            id: v.id,
            name: v.name,
            grid: null,
            spots: [],
            summary: strings.picker.plants(inVessel(v.id)),
            target: { type: "vessel", id: v.id },
          }),
        ),
    ],
  }));
}

/** The room and container holding a place, plus the picked spot when there is one. */
export function locate(
  rooms: PickerRoom[],
  t: PlacementTarget | null,
): { room: PickerRoom; container: Container; spot?: Spot } | null {
  if (!t) return null;
  for (const room of rooms)
    for (const container of room.containers) {
      if (container.target && container.target.type === t.type && container.target.id === t.id)
        return { room, container };
      const spot = t.type === "site" ? container.spots.find((x) => x.siteId === t.id) : undefined;
      if (spot) return { room, container, spot };
    }
  return null;
}

/** "Spare room · DWC tote A · Row 2 · spot 3", "Spare room · Cube tray", or "Not placed". */
export function placeLabel(rooms: PickerRoom[], t: PlacementTarget | null): string {
  const at = locate(rooms, t);
  if (!at) return strings.plants.notPlaced;
  return [at.room.name, at.container.name, at.spot?.label].filter(Boolean).join(" · ");
}
