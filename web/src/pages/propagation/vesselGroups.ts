import type { AreaView, VesselView } from "@rhizel/shared";
import { compareNames } from "../../compareNames";

export type VesselGroup = {
  key: string;
  room: { id: string; name: string };
  /** Null for the vessels standing in the room but in no area. */
  area: AreaView | null;
  vessels: VesselView[];
};

const byName = (a: VesselView, b: VesselView) => compareNames(a.name, b.name);

/**
 * The Propagate vessel list as groups: rooms in their order, in a room its areas by `sort`, then the vessels in no
 * area. Vessels run by name inside a group; a group with nothing in it is left out. A vessel naming an area that
 * isn't in `areas` counts as in no area.
 */
export function vesselGroups(
  rooms: { id: string; name: string }[],
  areas: AreaView[],
  vessels: VesselView[],
): VesselGroup[] {
  return rooms.flatMap((room) => {
    const here = vessels.filter((v) => v.location_id === room.id);
    const roomAreas = areas.filter((a) => a.location_id === room.id).sort((a, b) => a.sort - b.sort);
    const known = new Set(roomAreas.map((a) => a.id));
    const groups: VesselGroup[] = roomAreas.map((area) => ({
      key: `${room.id}:${area.id}`,
      room,
      area,
      vessels: here.filter((v) => v.area_id === area.id).sort(byName),
    }));
    groups.push({
      key: `${room.id}:none`,
      room,
      area: null,
      vessels: here.filter((v) => !v.area_id || !known.has(v.area_id)).sort(byName),
    });
    return groups.filter((g) => g.vessels.length > 0);
  });
}
