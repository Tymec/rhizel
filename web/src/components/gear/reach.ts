import type { EquipmentView } from "@rhizel/shared";
import { strings } from "../../strings";

const W = strings.gear.equipment.reachWords;

/** What a device reaches, in words for its row: "Whole room", "Grow shelf, Cube tray" or "Reaches nothing yet". */
export function reachText(e: Pick<EquipmentView, "whole_room" | "serves" | "beside">): string {
  const reach = e.whole_room ? W.wholeRoom : e.serves.length > 0 ? e.serves.map((s) => s.name).join(", ") : W.nothing;
  return e.beside.length > 0 ? `${reach} · ${W.beside(e.beside.length)}` : reach;
}
