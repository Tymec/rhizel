import type { AreaView, SystemView, VesselView } from "@rhizel/shared";

export type AreaGroup = { area: AreaView; systems: SystemView[]; vessels: VesselView[] };
export type RoomGroups = { areas: AreaGroup[]; loose: { systems: SystemView[]; vessels: VesselView[] } };

/**
 * A room's systems and vessels sorted into its areas (by sort, then name; empty areas stay) and the rest. Inside a
 * group systems come first, then vessels, each in the order the API gave them.
 */
export function groupRoom(areas: AreaView[], systems: SystemView[], vessels: VesselView[]): RoomGroups {
  const sorted = [...areas].sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name));
  const ids = new Set(sorted.map((a) => a.id));
  return {
    areas: sorted.map((area) => ({
      area,
      systems: systems.filter((s) => s.area_id === area.id),
      vessels: vessels.filter((v) => v.area_id === area.id),
    })),
    loose: {
      systems: systems.filter((s) => !s.area_id || !ids.has(s.area_id)),
      vessels: vessels.filter((v) => !v.area_id || !ids.has(v.area_id)),
    },
  };
}
