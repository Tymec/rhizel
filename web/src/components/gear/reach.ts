import type { AreaView, EquipmentView, PlantView, ScopeTarget, SystemView, VesselView } from "@rhizel/shared";
import { strings } from "../../strings";

const W = strings.gear.equipment.reachWords;

/** What a device reaches, in words for its row: "Whole room", "Grow shelf, Cube tray" or "Reaches nothing yet" (a camera "Sees nothing yet"). */
export function reachText(e: Pick<EquipmentView, "kind" | "whole_room" | "serves" | "beside">): string {
  // `beside` and `whole_room` may be missing in an answer saved on the phone before areas existed.
  const reach = e.whole_room
    ? W.wholeRoom
    : e.serves.length > 0
      ? e.serves.map((s) => s.name).join(", ")
      : e.kind === "camera"
        ? W.seesNothing
        : W.nothing;
  const beside = e.beside?.length ?? 0;
  return beside > 0 ? `${reach} · ${W.beside(beside)}` : reach;
}

/** A pick in the form: "type:id" (type is an area, system, vessel or plant). */
export const reachKey = (type: ScopeTarget, id: string) => `${type}:${id}`;
export const unkey = (k: string) => {
  const [type, id] = k.split(":") as [ScopeTarget, string];
  return { type, id };
};
export const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));

/** A system, vessel or plant of the room that a device can reach. */
export type Thing = {
  key: string;
  type: "system" | "vessel" | "plant";
  id: string;
  name: string;
  /** Systems and vessels: the area they stand in. */
  areaId: string | null;
  /** Plants: the key of the vessel or system holding them. */
  parent: string | null;
};

export type RoomThings = { areas: AreaView[]; systems: Thing[]; vessels: Thing[]; plants: Thing[] };

/** The room's live things: its areas, systems and vessels in use, and the alive plants placed in them. */
export function roomThings(
  areas: AreaView[],
  systems: SystemView[],
  vessels: VesselView[],
  plants: PlantView[],
  locationId?: string,
): RoomThings {
  return {
    areas,
    systems: systems
      .filter((s) => s.status !== "retired")
      .map((s) => ({
        key: reachKey("system", s.id),
        type: "system",
        id: s.id,
        name: s.name,
        areaId: s.area_id,
        parent: null,
      })),
    vessels: vessels
      .filter((v) => v.status === "active")
      .map((v) => ({
        key: reachKey("vessel", v.id),
        type: "vessel",
        id: v.id,
        name: v.name,
        areaId: v.area_id,
        parent: null,
      })),
    plants: plants.flatMap((p): Thing[] => {
      const at = p.placement;
      if (p.status !== "alive" || !at || (locationId && at.location_id !== locationId)) return [];
      const parent = at.type === "vessel" ? reachKey("vessel", at.vessel_id) : reachKey("system", at.system_id);
      return [{ key: reachKey("plant", p.id), type: "plant", id: p.id, name: p.name, areaId: null, parent }];
    }),
  };
}

export type ReachState = { wholeRoom: boolean; serves: string[] };

/** What the ticked areas cover now: their systems and vessels, and the plants inside a ticked or covered vessel. */
export function coveredKeys(state: ReachState, things: RoomThings): Set<string> {
  const covered = new Set<string>();
  const ticked = new Set(state.serves);
  for (const t of [...things.systems, ...things.vessels])
    if (t.areaId && ticked.has(reachKey("area", t.areaId))) covered.add(t.key);
  for (const p of things.plants) if (p.parent && (covered.has(p.parent) || ticked.has(p.parent))) covered.add(p.key);
  return covered;
}

/**
 * Every system, vessel and plant the device reaches now. A whole-room device reaches all of them; otherwise the
 * picks, what the ticked areas cover, and the plants inside anything reached.
 */
export function reachedKeys(state: ReachState, things: RoomThings): Set<string> {
  const reached = new Set<string>();
  if (state.wholeRoom) {
    for (const t of [...things.systems, ...things.vessels, ...things.plants]) reached.add(t.key);
    return reached;
  }
  for (const k of state.serves) if (!k.startsWith("area:")) reached.add(k);
  for (const k of coveredKeys(state, things)) reached.add(k);
  for (const p of things.plants) if (p.parent && reached.has(p.parent)) reached.add(p.key);
  return reached;
}

/** The picks to store: a plant pick inside something the picks already cover is dropped (it would be split twice). */
export function cleanServes(state: ReachState, things: RoomThings): string[] {
  const covered = coveredKeys(state, things);
  return state.serves.filter((k) => !(k.startsWith("plant:") && covered.has(k)));
}
