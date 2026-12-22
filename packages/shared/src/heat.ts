import { z } from "zod";
import { SERVE_TARGETS, type ServeTarget } from "./gear.js";

/** Something a heater can warm: a tray (vessel), a system or a plant. */
export const HeatPlaceSchema = z.object({ type: z.enum(SERVE_TARGETS), id: z.uuid() });
export type HeatPlace = z.infer<typeof HeatPlaceSchema>;

/** PUT /api/equipment/:id/warms: everything the heater warms from now on; empty = nothing. */
export const WarmsSchema = z.object({ places: z.array(HeatPlaceSchema).max(50) });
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
} as const;
