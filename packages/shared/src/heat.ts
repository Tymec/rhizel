import { z } from "zod";
import { SERVE_TARGETS, type ServeTarget } from "./gear.js";

/** Something a heater can warm: a tray (vessel), a system or a plant. */
export const HeatPlaceSchema = z.object({ type: z.enum(SERVE_TARGETS), id: z.uuid() });
export type HeatPlace = z.infer<typeof HeatPlaceSchema>;

/**
 * PUT /api/equipment/:id/warms: everything the heater warms from now on; empty = nothing. `was`: what the sender
 * believes it warms now; when that is no longer true nothing changes (409), so a stale list can't drop a place.
 */
export const WarmsSchema = z.object({
  places: z.array(HeatPlaceSchema).max(50),
  was: z.array(HeatPlaceSchema).max(500).optional(),
});
export type Warms = z.infer<typeof WarmsSchema>;

/** POST /api/vessels/:id/heat: the heater warms this tray only, or this tray as well with `also`. */
export const PutOnHeatSchema = z.object({ equipment_id: z.uuid(), also: z.boolean().optional() });
export type PutOnHeat = z.infer<typeof PutOnHeatSchema>;

/** The assistant's move: these places only, these as well, or these no longer. */
export const HEAT_MODES = ["only", "add", "take_off"] as const;
export type HeatMode = (typeof HEAT_MODES)[number];

/** What a heater warms now, each place with since when (null = not recorded) and how many seed batches it holds. */
export type HeaterWarms = {
  equipment_id: string;
  name: string;
  setpoint_c: number | null;
  places: { type: ServeTarget; id: string; name: string; since: string | null; batches: number }[];
};

/** GET /api/vessels/:id/heat. */
export type TrayHeat = {
  vessel_id: string;
  /** The heaters this tray was picked for, since when. */
  on: { equipment_id: string; name: string; setpoint_c: number | null; since: string | null }[];
  /** Every heater in the tray's room that can be put under it, with what each warms now. */
  heaters: HeaterWarms[];
  /** Heaters that warm the whole room: they never put a tray "on heat". */
  whole_room: { equipment_id: string; name: string }[];
};

export const HEAT_MESSAGES = {
  notHeater: "Only a heater can warm things",
  retired: "That heater is retired",
  wholeRoom: "That heater warms the whole room, so it can't be moved from tray to tray",
  changed: "What it warms was changed meanwhile. Check the list and save again.",
} as const;

/** The task on a tray whose seeds are up, and the line under it: "10 of 12 tomato seeds are up". */
export const HEAT_TASK_TEXT = "Take off heat";
export const heatHint = (sprouted: number, sown: number, kind: string) =>
  `${sprouted} of ${sown} ${kind.toLowerCase()} seeds are up`;

/** The stored setting that keeps when the app began recording heat (an ISO time). Set once, never by the grower. */
export const HEAT_SINCE_KEY = "heat_since";

/**
 * How a batch was sprouted. On heat: a heater was under its tray for more than half of the days from sowing to the
 * first sprout; part: on some of them; not known: sown before heat was recorded.
 */
export const HEAT_CLASSES = ["on_heat", "part", "no_heat", "not_known"] as const;
export type HeatClass = (typeof HEAT_CLASSES)[number];

/** Days in a row on one heater, or off heat (`equipment_id` null). Both days count. */
export type HeatSpan = {
  /** Null also for a heater that was deleted since; `name` still says which it was. */
  equipment_id: string | null;
  /** Null = off heat. */
  name: string | null;
  from: string;
  /** Null = still so. */
  to: string | null;
  days: number;
  /** The heater's set temperature when the span ended, when known. */
  setpoint_c: number | null;
};

export type BatchHeat = {
  class: HeatClass;
  /** The first day heat was recorded; a batch sown before it is not known. */
  recorded_since: string | null;
  /** From sowing to today (or the day the batch was done), the first and last day counted. Null when not known. */
  days_on_heat: number | null;
  days: number;
  /** What the class is worked out from: the days from sowing up to the first sprout. Null when not known. */
  until_sprout: { days_on_heat: number; days: number; sprouted_on: string | null } | null;
  /** Newest first, covering every day; empty when not known. */
  spans: HeatSpan[];
  /** Heaters that warmed the tray's whole room meanwhile: said, but never counted as on heat. */
  whole_room: { equipment_id: string; name: string }[];
};

/** Below these, on each side, a comparison says nothing. */
export const HEAT_COMPARE_MIN = { batches: 2, seeds: 20 } as const;

export type HeatGroup = {
  batches: number;
  sown: number;
  sprouted: number;
  /** 0 to 1; null while there is too little to compare. */
  rate: number | null;
  /** Average days from sowing to the first sprout, over the batches where it is known; null as above. */
  days_to_first_sprout: number | null;
  /** How many of these batches also had a heater warming their whole room. */
  whole_room: number;
};

/** One plant kind's batches on heat and without heat, side by side. */
export type HeatComparison = {
  species_id: string;
  on_heat: HeatGroup;
  no_heat: HeatGroup;
  /** Both sides have HEAT_COMPARE_MIN batches and seeds. */
  enough: boolean;
  /** Batches on neither side: on heat part of the time, heat not known, not counted yet or nothing up yet. */
  left_out: { part: number; not_known: number; not_counted: number };
};

/** GET /api/seed-batches/:id/heat. */
export type BatchHeatView = { heat: BatchHeat; compare: HeatComparison };
