import { type EquipmentKind, type EquipmentPatch, EQUIPMENT_MESSAGES as M } from "@rhizel/shared";
import { HttpError } from "../errors.js";
import { type GearState, scheduleHours } from "./energy.js";

const bad = (message: string) => new HttpError(400, "invalid_input", message);

export const NO_STATE: GearState = {
  level: null,
  levelMax: null,
  onAt: null,
  offAt: null,
  setpointC: null,
  measuredWatts: null,
  measuredLevel: null,
};

/** What a kind keeps when equipment changes kind: measured watts stay, but stop scaling with a level. */
function keepForKind(s: GearState, kind: EquipmentKind): GearState {
  const hasLevel = kind === "light" || kind === "fan";
  return {
    level: hasLevel ? s.level : null,
    levelMax: hasLevel ? s.levelMax : null,
    onAt: kind === "light" ? s.onAt : null,
    offAt: kind === "light" ? s.offAt : null,
    setpointC: kind === "heater" ? s.setpointC : null,
    measuredWatts: s.measuredWatts,
    measuredLevel: hasLevel ? s.measuredLevel : null,
  };
}

/**
 * The gear state after a create or patch: the stored one (cleared of what a new kind lacks), then what the request
 * sends. Throws a plain 400 for a kind that can't have a field, a first level on equipment with watts that doesn't
 * resend them, and impossible levels or times. `hours` is set when both times are, whatever the request sends.
 */
export function resolveState(
  old: GearState,
  oldKind: EquipmentKind | null,
  kind: EquipmentKind,
  input: EquipmentPatch,
  oldWatts: number | null,
): { state: GearState; hours: number | null } {
  const s = keepForKind(old, kind);
  if (oldKind !== null && oldKind !== kind) {
    // Measured watts stay, but with no level to scale by.
    s.measuredLevel = null;
    // A fan's speed steps mean nothing as a light's dim %: they go (a fan in percent keeps its level).
    if (kind === "light" && s.levelMax !== null && s.levelMax !== 100) {
      s.level = null;
      s.levelMax = null;
    }
  }
  const hasLevel = kind === "light" || kind === "fan";

  if (input.level != null || input.level_max != null) if (!hasLevel) throw bad(M.levelWrongKind);
  if (input.level === null) {
    s.level = null;
    s.levelMax = null;
  }
  if (input.level_max === null) {
    s.level = null;
    s.levelMax = null;
  }
  if (typeof input.level_max === "number") s.levelMax = input.level_max;
  if (typeof input.level === "number") {
    s.level = input.level;
    if (s.levelMax === null) {
      if (kind === "light") s.levelMax = 100;
      else throw bad(M.levelMaxNeeded);
    }
  }
  if (s.levelMax !== null && s.level === null) throw bad(M.levelNeeded);
  if (s.levelMax !== null) {
    if (kind === "light" && s.levelMax !== 100) throw bad(M.lightMax);
    if (kind === "fan" && s.levelMax > 10 && s.levelMax !== 100) throw bad(M.fanMax);
    if (s.level! > s.levelMax) throw bad(M.levelOutOfRange);
  }
  // A first level on equipment with watts must resend them: they were "about what it uses", now full power.
  if (old.level === null && s.level !== null && oldWatts !== null && input.watts === undefined) {
    throw bad(M.levelNeedsWatts(oldWatts, s.level));
  }

  if (input.on_at != null || input.off_at != null) if (kind !== "light") throw bad(M.scheduleWrongKind);
  if (input.on_at !== undefined) s.onAt = input.on_at;
  if (input.off_at !== undefined) s.offAt = input.off_at;
  if ((s.onAt === null) !== (s.offAt === null)) throw bad(M.scheduleHalf);
  if (s.onAt !== null && s.onAt === s.offAt) throw bad(M.scheduleEqual);

  if (input.setpoint_c != null && kind !== "heater") throw bad(M.setpointWrongKind);
  if (input.setpoint_c !== undefined) s.setpointC = input.setpoint_c;

  if (input.measured_watts !== undefined) {
    s.measuredWatts = input.measured_watts;
    s.measuredLevel = input.measured_watts === null ? null : s.level;
  }
  return { state: s, hours: s.onAt && s.offAt ? scheduleHours(s.onAt, s.offAt) : null };
}
