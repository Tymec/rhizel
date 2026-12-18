import { z } from "zod";
import type { CareKind } from "./care.js";
import { type LightState, type NodeLightConfig, NodeLightConfigSchema, WAKE_MAX_S, WAKE_MIN_S } from "./nodes.js";

/** The passive pot types a battery pot node can serve (07 §2). */
export const PASSIVE_POT_TYPES = ["soil_pot", "hydroculture", "kratky", "water_culture"] as const;
export type PotType = (typeof PASSIVE_POT_TYPES)[number];
/** A built-in template is named after its pot type. */
export type BuiltinKey = PotType;

/** What a sensor port is used for; `none` = nothing plugged in. */
export const PORT_KINDS = ["moisture", "float", "water_temp", "soil_temp", "none"] as const;
export type PortKind = (typeof PORT_KINDS)[number];
/** The entity a port kind publishes. */
export const PORT_ENTITY: Record<Exclude<PortKind, "none">, string> = {
  moisture: "soil_moisture",
  float: "level_pot",
  water_temp: "water_temp",
  soil_temp: "soil_temp",
};

/** What a short press of the node's button does. */
export const POT_BUTTONS = ["watered", "fed", "misted", "checked", "nothing"] as const;
export type PotButton = (typeof POT_BUTTONS)[number];

/** When a reading makes a task due: never (`off`), at once, or after the float has been down a few days. */
export const TriggerSchema = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("off") }),
  z.object({ mode: z.literal("now") }),
  z.object({ mode: z.literal("after_days"), days: z.number().int().min(1).max(14) }),
]);
export type Trigger = z.infer<typeof TriggerSchema>;

export const PortsSchema = z.object({ a: z.enum(PORT_KINDS), b: z.enum(PORT_KINDS) });
export type Ports = z.infer<typeof PortsSchema>;

export const PotSettingsSchema = z.object({
  ports: PortsSchema,
  trigger: TriggerSchema,
  button: z.enum(POT_BUTTONS),
  report_s: z.number().int().min(WAKE_MIN_S).max(WAKE_MAX_S),
  /** null = follow the global status-light settings. */
  light: NodeLightConfigSchema.nullable(),
});
export type PotSettings = z.infer<typeof PotSettingsSchema>;

const PORT_FITS: Record<Exclude<PortKind, "none">, (t: PotType) => boolean> = {
  moisture: (t) => t === "soil_pot",
  float: (t) => t !== "soil_pot",
  soil_temp: (t) => t === "soil_pot",
  water_temp: (t) => t !== "soil_pot",
};

/** Does this port kind make sense on this pot type? `none` fits everywhere. */
export function portFitsPotType(kind: PortKind, t: PotType): boolean {
  return kind === "none" || PORT_FITS[kind](t);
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

export type TemplateRef = { builtin: BuiltinKey } | { id: string };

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
/** After a close or any care log of the kind the node's readings stay quiet for this long. */
export const POT_PAUSE_MS = 1_800_000;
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

export type DryLevelView = {
  pct: number;
  source: "plant" | "species" | "default";
  species_pct: number | null;
  suggestion: { pct: number; median_of: number } | null;
};
