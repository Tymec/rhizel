import { z } from "zod";

// The leaf pieces of the pot settings: `nodes.ts` and `potNode.ts` both build on them (no import cycle).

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

export const TemplateRefSchema = z.union([
  z.strictObject({ builtin: z.enum(PASSIVE_POT_TYPES) }),
  z.strictObject({ id: z.uuid() }),
]);
export type TemplateRef = z.infer<typeof TemplateRefSchema>;
