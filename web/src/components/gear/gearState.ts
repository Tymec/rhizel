import type { EquipmentKind } from "@rhizel/shared";
import { strings } from "../../strings";

const L = strings.gear.equipment.level;

type State = {
  kind: EquipmentKind;
  level: number | null;
  level_max: number | null;
  on_at: string | null;
  off_at: string | null;
  setpoint_c: number | null;
};

/** The set parts of a piece of gear's state, in words: "20 %", "06:00–22:00", "Speed 1 of 4", "Set 27 °C". */
export function stateParts(s: State): string[] {
  const parts: string[] = [];
  if (s.kind === "light") {
    if (s.level !== null) parts.push(L.pct(s.level));
    if (s.on_at && s.off_at) parts.push(L.window(s.on_at, s.off_at));
  } else if (s.kind === "fan") {
    if (s.level !== null && s.level_max !== null)
      parts.push(s.level_max === 100 ? L.pct(s.level) : L.speedText(s.level, s.level_max));
  } else if (s.kind === "heater" && s.setpoint_c !== null) parts.push(L.set(s.setpoint_c));
  return parts;
}

/** Whether a kind has a Level and schedule section at all. */
export const hasLevelSection = (kind: EquipmentKind) => kind === "light" || kind === "fan" || kind === "heater";

/** One level in words: "20 %" for a light (or a fan counted in percent), "Speed 2 of 4" for a stepped fan. */
export const levelWord = (level: number, levelMax: number | null): string =>
  levelMax !== null && levelMax !== 100 ? L.speedText(level, levelMax) : L.pct(level);
