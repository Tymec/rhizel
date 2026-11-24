import type { Container } from "./layout.js";

export const SYSTEM_TYPES = [
  "dwc",
  "rdwc",
  "nft",
  "tower",
  "kratky",
  "hydroculture",
  "soil_pot",
  "water_culture",
] as const;
export type SystemType = (typeof SYSTEM_TYPES)[number];

/** rdwc, nft and tower are enabled at M7 together with T2 containment (WS-CON-03). */
export const CREATABLE_TYPES = [
  "dwc",
  "kratky",
  "hydroculture",
  "soil_pot",
  "water_culture",
] as const satisfies readonly SystemType[];
export type CreatableType = (typeof CREATABLE_TYPES)[number];

export const WATER_RISK_LEVELS = ["none", "static", "active"] as const;
export type WaterRisk = (typeof WATER_RISK_LEVELS)[number];

/** Free water above this many litres is `static` (06 §2). */
export const STATIC_WATER_THRESHOLD_L = 3;

export const RESERVOIRLESS_TYPES: readonly SystemType[] = ["soil_pot"];

export const SYSTEM_STATUSES = ["commissioning", "active", "retired"] as const;
export type SystemStatus = (typeof SYSTEM_STATUSES)[number];

export const COMMISSIONING_KINDS = ["leak_test", "t2_worksheet", "sensor_checklist"] as const;
export type CommissioningKind = (typeof COMMISSIONING_KINDS)[number];

export const SYSTEM_LOG_KINDS = [
  "override_changed",
  "status_changed",
  "layout_changed",
  "container_changed",
  "leak_test",
] as const;
export type SystemLogKind = (typeof SYSTEM_LOG_KINDS)[number];

const ALWAYS_ACTIVE: readonly SystemType[] = ["rdwc", "nft", "tower"];
const STATIC_BY_DEFAULT: readonly SystemType[] = ["dwc", "kratky"];

const rank = (r: WaterRisk) => WATER_RISK_LEVELS.indexOf(r);
const stricter = (a: WaterRisk, b: WaterRisk): WaterRisk => (rank(a) >= rank(b) ? a : b);

function computedRisk(type: SystemType, container?: Container): WaterRisk {
  if (ALWAYS_ACTIVE.includes(type)) return "active";
  // For soil pots volume_l is the pot size, not free water; only the override raises it.
  if (type === "soil_pot") return "none";
  const volume = container?.volume_l;
  if (volume !== undefined) return volume > STATIC_WATER_THRESHOLD_L ? "static" : "none";
  return STATIC_BY_DEFAULT.includes(type) ? "static" : "none";
}

/** The override can only raise the computed level, never lower it. */
export function waterRisk(type: SystemType, container?: Container, override?: WaterRisk | null): WaterRisk {
  const computed = computedRisk(type, container);
  return override ? stricter(computed, override) : computed;
}

export function initialStatus(risk: WaterRisk): "commissioning" | "active" {
  return risk === "none" ? "active" : "commissioning";
}
