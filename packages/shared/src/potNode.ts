import { z } from "zod";
import type { CareKind } from "./care.js";
import type { LightState, NodeLightConfig } from "./nodes.js";
import { PotSettingsSchema } from "./nodes.js";
import type { PortKind, Ports, PotButton, PotType, Trigger } from "./potBasics.js";
import { PASSIVE_POT_TYPES } from "./potBasics.js";

export * from "./potBasics.js";

/** Does this port kind make sense on this pot type? `none` fits everywhere. */
export function portFitsPotType(kind: PortKind, t: PotType): boolean {
  switch (kind) {
    case "moisture":
    case "soil_temp":
      return t === "soil_pot";
    case "float":
    case "water_temp":
      return t !== "soil_pot";
    default:
      return true;
  }
}

function checkPorts(v: { pot_type?: PotType; ports?: Ports }, ctx: z.RefinementCtx): void {
  if (!v.pot_type || !v.ports) return;
  for (const side of ["a", "b"] as const) {
    if (!portFitsPotType(v.ports[side], v.pot_type))
      ctx.addIssue({
        code: "custom",
        path: ["ports", side],
        message: `This port doesn't fit a ${v.pot_type === "soil_pot" ? "soil" : v.pot_type.replace("_", " ")} pot`,
      });
  }
}

const TemplateFieldsSchema = PotSettingsSchema.extend({
  name: z.string().trim().min(1).max(40),
  icon: z.string().min(1).max(8),
  pot_type: z.enum(PASSIVE_POT_TYPES),
});

export const TemplateInputSchema = TemplateFieldsSchema.superRefine(checkPorts);
export type TemplateInput = z.infer<typeof TemplateInputSchema>;
/** A change; a patch carrying both a pot type and ports is checked the same way, the server checks the merged result. */
export const TemplatePatchSchema = TemplateFieldsSchema.partial().superRefine(checkPorts);
export type TemplatePatch = z.infer<typeof TemplatePatchSchema>;

export type TemplateView = {
  /** The built-in key, or the template's id. */
  key: string;
  builtin: boolean;
  id: string | null;
  name: string;
  icon: string;
  pot_type: PotType;
  ports: Ports;
  trigger: Trigger;
  button: PotButton;
  report_s: number;
  light: NodeLightConfig | null;
  node_count: number;
};

const builtin = (
  key: PotType,
  name: string,
  icon: string,
  ports: Ports,
  trigger: Trigger = { mode: "now" },
): TemplateView => ({
  key,
  builtin: true,
  id: null,
  name,
  icon,
  pot_type: key,
  ports,
  trigger,
  button: "watered",
  report_s: 10_800,
  light: null,
  node_count: 0,
});

export const BUILTIN_TEMPLATES: Record<PotType, TemplateView> = {
  soil_pot: builtin("soil_pot", "Soil pot", "🪴", { a: "moisture", b: "none" }),
  hydroculture: builtin(
    "hydroculture",
    "Hydroculture",
    "💧",
    { a: "float", b: "none" },
    { mode: "after_days", days: 2 },
  ),
  kratky: builtin("kratky", "Kratky", "🫙", { a: "float", b: "water_temp" }),
  water_culture: builtin("water_culture", "Water culture", "🥛", { a: "float", b: "water_temp" }),
};

/** The care kind that tops up or waters this pot type: soil is watered, the others are topped up. */
export function potWaterKind(t: PotType): "water" | "top_up" {
  return t === "soil_pot" ? "water" : "top_up";
}

/** The care the button logs: Water/Top up/Refill, Fed (feed plus the water kind), Misted, Checked. */
export function buttonKinds(t: PotType, b: PotButton): CareKind[] {
  switch (b) {
    case "watered":
      return [potWaterKind(t)];
    case "fed":
      return ["fertilize", potWaterKind(t)];
    case "misted":
      return ["mist"];
    case "checked":
      return ["check"];
    case "nothing":
      return [];
  }
}

/** The care kind a reading makes due. */
export function readingKind(t: PotType): "water" | "top_up" {
  return potWaterKind(t);
}

/** Does the type fall back to its interval when the node isn't watching? (Soil and Kratky do.) */
export function hasFallback(t: PotType): boolean {
  return t === "soil_pot" || t === "kratky";
}

/** Dry level when neither the plant nor its species names one, percent. */
export const DRY_DEFAULT_PCT = 30;
/** Recovery is the dry level plus this many points. */
export const DRY_RECOVER_PTS = 5;
/** A second press of the same kind inside this window is the same press. */
export const PRESS_DEDUPE_MS = 600_000;
/** A task created less than this long before a press still counts as "before the press". */
export const PRESS_GRACE_MS = 120_000;
/** Waterings needed before a new dry level is suggested. */
export const SUGGEST_AFTER = 5;
/** The median reading must differ from the dry level by this many points to suggest. */
export const SUGGEST_GAP_PTS = 5;
/** A reading counts for a suggestion only when taken this long before the care. */
export const SUGGEST_READ_BEFORE_MS = 600_000;

export type WatchState = {
  state: "watched" | "schedule" | "not_watched" | "none";
  reason: "offline" | "uncalibrated" | "unverified" | "trigger_off" | "not_pot" | null;
  since: string | null;
};

export type PotNodeView = {
  pot_type: PotType | null;
  template: { key: string; name: string; edited: boolean } | null;
  ports: Ports | null;
  trigger: Trigger | null;
  button: PotButton | null;
  watch: WatchState;
  last_attention: LightState | null;
};

/**
 * `plant.soil_moisture` (the plant page's readings card): the newest soil moisture reading of the soil pot the plant
 * is in, from the pot node's bound moisture probe (`source` "node") or from an external device (`source` "device",
 * MQ). `value` is what the server stores (a percent, `unit` "%"), null when the reading had none; `at` is null before
 * the first reading. Null when the plant isn't in a soil pot with a moisture probe or a device reading, and in plant
 * lists.
 *
 * - node: the newest ok or uncalibrated reading since the probe came to this pot (a warming-up, stale or faulty one
 *   is passed over). `calibrated` is false when that reading isn't calibrated (or there is none yet): watering then
 *   stays on the interval. `node_id` and `entity_id` name the bound probe (the card's calibrate link opens that
 *   one); `stale` is always false (the reading's own time says how old it is).
 * - device: the device's newest value; `calibrated` is null (a device has no calibration here), `node_id` and
 *   `entity_id` are null, `device_id` and `device_name` name it. `stale` is true past the device's stale time:
 *   watering is then on the interval and the value is only an older reading.
 *
 * The pot's probe wins while it watches the pot, or while no fresh device reading is there.
 */
export const SoilMoistureViewSchema = z.object({
  value: z.number().nullable(),
  unit: z.string(),
  at: z.string().nullable(),
  calibrated: z.boolean().nullable(),
  source: z.enum(["node", "device"]),
  node_id: z.string().nullable(),
  entity_id: z.string().nullable(),
  device_id: z.string().nullable(),
  device_name: z.string().nullable(),
  stale: z.boolean(),
});
export type SoilMoistureView = z.infer<typeof SoilMoistureViewSchema>;

export type DryLevelView = {
  pct: number;
  source: "plant" | "species" | "default";
  species_pct: number | null;
  /** A learned level to answer; always null in plant lists (only one plant's view works it out). */
  suggestion: { pct: number; median_of: number } | null;
};
