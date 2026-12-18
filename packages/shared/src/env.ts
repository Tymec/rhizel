import { z } from "zod";
import type { LIGHT_LEVELS, Range } from "./species.js";

/** What a hand reading can be about. A batch is accepted on input only (it resolves to its vessel). */
export const ENV_TARGETS = ["area", "system", "vessel", "plant", "equipment"] as const;
export type EnvTarget = (typeof ENV_TARGETS)[number];
export const ENV_METRICS = ["lux", "probe_c"] as const;
export type EnvMetric = (typeof ENV_METRICS)[number];
export const ENV_RANGES: Record<EnvMetric, readonly [number, number]> = { lux: [0, 200000], probe_c: [-10, 60] };
export const ENV_INPUT_TARGETS = [...ENV_TARGETS, "batch"] as const;

export const EnvReadingInputSchema = z.object({
  target_type: z.enum(ENV_INPUT_TARGETS),
  target_id: z.uuid(),
  metric: z.enum(ENV_METRICS),
  value: z.number(),
  time: z.iso.datetime({ offset: true }).optional(),
  note: z.string().trim().max(500).optional(),
});
export type EnvReadingInput = z.input<typeof EnvReadingInputSchema>;

export const EnvReadingQuerySchema = z.object({
  target_type: z.enum(ENV_TARGETS),
  target_id: z.uuid(),
  metric: z.enum(ENV_METRICS),
  from: z.iso.datetime({ offset: true }).optional(),
  to: z.iso.datetime({ offset: true }).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
  before: z.iso.datetime({ offset: true }).optional(),
});
export type EnvReadingQuery = z.infer<typeof EnvReadingQuerySchema>;

/** A light's state when a lux reading was taken. */
export type LampState = {
  equipment_id: string;
  name: string;
  level: number | null;
  level_max: number | null;
  /** HH:MM, or null without a schedule. */
  on_at: string | null;
  off_at: string | null;
};

export type EnvReadingView = {
  id: string;
  target_type: EnvTarget;
  target_id: string;
  metric: EnvMetric;
  value: number;
  time: string;
  note: string | null;
  /** Lux readings: the lights reaching the target when it was read. */
  lights: LampState[];
  /** Where the value came from (MQ): a hand reading, or an external device's (then `id` is its reading's). */
  source?: "hand" | "device";
  /** Device values: its device is off or quiet past its staleness time. */
  stale?: boolean;
  device_name?: string | null;
};

export const ENV_MESSAGES = {
  pairing: (metric: EnvMetric) =>
    metric === "lux"
      ? "Light is read on an area, system, vessel, plant or tray"
      : "Probe temperature is read on equipment",
  future: "A reading can't be from the future",
  outOfRange: (metric: EnvMetric) =>
    metric === "lux" ? "Light must be between 0 and 200,000 lux" : "Probe temperature must be between -10 and 60 °C",
  noTarget: "No such thing to read",
  noReading: "No such reading",
} as const;

export const LightQuerySchema = z.object({
  type: z.enum(["plant", "system", "vessel", "batch", "area"]),
  id: z.uuid(),
});
export type LightQuery = z.infer<typeof LightQuerySchema>;

export type AreaLux = {
  value: number;
  time: string;
  /** Where it came from (MQ); device values say whether they're stale and which device sent them. */
  source?: "hand" | "device";
  stale?: boolean;
  device_name?: string | null;
};
export type LightVerdict = "low" | "in_range" | "high";
/** A plant's light: the newest reading that reaches it, against its range. */
export type LightView = {
  lux: number;
  from: { type: "plant" | "system" | "vessel" | "area"; id: string; name: string };
  time: string;
  /** Older than STALE_LIGHT_DAYS, or a device value its device has gone quiet on: shown with its date, no verdict. */
  stale: boolean;
  range: Range | null;
  range_from: "stage" | "override" | "light" | null;
  verdict: LightVerdict | null;
  /** mol/m2/day; only when a lit lamp with hours reaches the plant. */
  dli: number | null;
  dli_range: Range | null;
  dli_verdict: LightVerdict | null;
  /** The lights reaching it now differ from those when it was read. */
  changed_since: boolean;
  /** Where the lux came from (MQ): a hand reading or an external device (named). */
  source?: "hand" | "device";
  device_name?: string | null;
};

/** A plant's light, or just the latest lux of a space (no verdict: what it holds can differ). */
export type LightResult = { light: LightView | null } | { lux: AreaLux | null };

/** Used when a profile has no `lux`: bands from the plain light level. */
export const LIGHT_FALLBACK: Record<(typeof LIGHT_LEVELS)[number], Range> = {
  low: [500, 2500],
  medium: [2500, 10000],
  bright_indirect: [10000, 20000],
  direct: [20000, 50000],
};
export const STALE_LIGHT_DAYS = 30;
/** Lux per PPFD (umol/m2/s) for white LEDs. */
export const LUX_PER_PPFD = 70;

/** Daily light integral (mol/m2/day), rounded, from lux and hours lit. */
export function dliFrom(lux: number, hours: number): number {
  return Math.round((lux / LUX_PER_PPFD) * hours * 0.0036);
}
/** Edges count as in range. */
export function verdictFor(value: number, range: Range): LightVerdict {
  return value < range[0] ? "low" : value > range[1] ? "high" : "in_range";
}
