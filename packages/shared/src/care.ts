import { z } from "zod";
import { UsesSchema } from "./gear.js";
import type { VesselKind } from "./propagation.js";
import type { Range } from "./species.js";
import type { SystemType, WaterRisk } from "./systems.js";
import { addDays, daysBetween } from "./time.js";

/** Care scopes in v1. A system's reservoir is 1:1 with it, so reservoir care is scoped to the system. */
export const CARE_SCOPES = ["system", "vessel", "plant"] as const;
export type CareScope = (typeof CARE_SCOPES)[number];
/** What upkeep (rules, tasks, logs) can be scoped to: the care scopes and a piece of equipment. Readings stay on CARE_SCOPES. */
export const UPKEEP_SCOPES = [...CARE_SCOPES, "equipment"] as const;
export type UpkeepScope = (typeof UPKEEP_SCOPES)[number];

/** The only care kinds that make sense for a tool or other piece of equipment. */
export const EQUIPMENT_CARE_KINDS: readonly CareKind[] = ["calibrate", "clean", "check", "custom"];
/** The plain message for a kind equipment can't have, or null when it can. */
export function equipmentKindError(kind: CareKind): string | null {
  return EQUIPMENT_CARE_KINDS.includes(kind)
    ? null
    : "Equipment upkeep is cleaning, checking, calibrating or something of your own";
}

/** 04 §4a kinds, in the order tiles and task lists show them. */
export const CARE_KINDS = [
  "top_up",
  "reservoir_change",
  "reading",
  "ph_adjust",
  "ec_adjust",
  "flush",
  "clean",
  "calibrate",
  "check",
  "check_trays",
  "water",
  "fertilize",
  "rotate",
  "repot",
  "prune",
  "wipe_leaves",
  "mist",
  "change_water",
  "treat",
  "custom",
] as const;
export type CareKind = (typeof CARE_KINDS)[number];

/** Kinds that save on one tap, with no sheet (UI design §5). */
export const ONE_TAP_KINDS: readonly CareKind[] = [
  "flush",
  "clean",
  "calibrate",
  "check",
  "check_trays",
  "water",
  "fertilize",
  "rotate",
  "repot",
  "prune",
  "wipe_leaves",
  "mist",
  "change_water",
  "treat",
  "custom",
];

/** Kinds that act on the shared reservoir: logged on a plant, they go to its system. */
export const RESERVOIR_KINDS: readonly CareKind[] = [
  "top_up",
  "reservoir_change",
  "reading",
  "ph_adjust",
  "ec_adjust",
  "flush",
];

export const READING_METRICS = ["ph", "ec", "water_c"] as const;
export type ReadingMetric = (typeof READING_METRICS)[number];

const at = z.iso.datetime({ offset: true }).optional();
const scope = { scope_type: z.enum(UPKEEP_SCOPES), scope_id: z.uuid() };
const readingScope = { scope_type: z.enum(CARE_SCOPES), scope_id: z.uuid() };
const ph = z.number().min(0).max(14);
const ec = z.number().min(0).max(20);

export const CareDataSchema = z
  .object({
    litres: z.number().positive().max(10000),
    product: z.string().trim().min(1).max(80),
    ml: z.number().positive().max(10000),
    volume_l: z.number().positive().max(10000),
    ph_before: ph,
    ph_after: ph,
    ec_before: ec,
    ec_after: ec,
    /** A hand calibration: how far the probe's slope is from ideal, in percent. A note only. */
    slope_pct: z.number().min(0).max(150),
  })
  .partial()
  .strict();
export type CareData = z.infer<typeof CareDataSchema>;

export const MaintenanceInputSchema = z.object({
  ...scope,
  kind: z.enum(CARE_KINDS).exclude(["reading"]),
  at,
  data: CareDataSchema.optional(),
  note: z.string().max(2000).optional(),
  uses: UsesSchema.optional(),
});
export type MaintenanceInput = z.infer<typeof MaintenanceInputSchema>;

const readingValues = {
  ph: ph.optional(),
  ec: ec.optional(),
  water_c: z.number().min(-5).max(50).optional(),
  note: z.string().max(2000).optional(),
};
const someMetric = (r: { ph?: number; ec?: number; water_c?: number }) =>
  r.ph !== undefined || r.ec !== undefined || r.water_c !== undefined;

export const ReadingInputSchema = z
  .object({ ...readingScope, at, ...readingValues })
  .refine(someMetric, { message: "Give at least one of pH, EC or water temperature" });
export type ReadingInput = z.infer<typeof ReadingInputSchema>;

const everyDays = z.number().int().min(1).max(365);
export const RuleInputSchema = z.object({
  ...scope,
  kind: z.enum(CARE_KINDS),
  every_days: everyDays.nullable(),
  text: z.string().trim().min(1).max(120).optional(),
});
export type RuleInput = z.infer<typeof RuleInputSchema>;
export const RulePatchSchema = z.object({ every_days: everyDays.nullable(), enabled: z.boolean() }).partial();
export type RulePatch = z.infer<typeof RulePatchSchema>;

const ymd = z.iso.date();
export const OneOffInputSchema = z.object({
  ...scope,
  kind: z.enum(CARE_KINDS),
  due: ymd,
  text: z.string().trim().min(1).max(120).optional(),
});
export type OneOffInput = z.infer<typeof OneOffInputSchema>;

/** When the phone last loaded the task as open (offline queue): a task done since then isn't done again. */
const seen_at = z.iso.datetime({ offset: true }).optional();

export const DoneSchema = z.object({
  at,
  seen_at,
  data: CareDataSchema.optional(),
  reading: z
    .object(readingValues)
    .refine(someMetric, { message: "Give at least one of pH, EC or water temperature" })
    .optional(),
  uses: UsesSchema.optional(),
});
export type DoneInput = z.infer<typeof DoneSchema>;
/** `at`: when the grower tapped (queued offline); the days count from that day. */
export const SnoozeSchema = z.object({ days: z.number().int().min(1).max(30), at, seen_at });
export const SkipSchema = z.object({ at, seen_at });

// ------------------------------------------------------------------------------- away mode and catch up

/** A safety check (WS-DET-09: every tray is dry). Away mode never pauses it and Catch up never skips it. */
export function isSafetyCheck(kind: CareKind): boolean {
  return kind === "check_trays";
}

/**
 * The tasks away mode leaves alone: safety checks, and a top-up a sensor asked for (low water; a pot float's task is
 * the only word of it). pH or EC slightly off target waits like other care. `alertStaysWhileAway` is the same rule
 * for alerts.
 */
export function staysWhileAway(t: { kind: CareKind; source: string }): boolean {
  return isSafetyCheck(t.kind) || (t.source === "reading" && t.kind === "top_up");
}

/** Away mode is on through the last day. `today` is the day in the app's time zone. */
export function isAway(away: { until: string } | null | undefined, today: string): boolean {
  return !!away && today <= away.until;
}

const CATCH_UP_SKIPS: readonly CareKind[] = ["mist", "rotate", "wipe_leaves", "check"];
/**
 * What Catch up ticks by itself: the small plant jobs a missed round does not matter for. One-off reminders (skipping
 * drops them) and equipment checks stay to do.
 */
export function catchUpDefault(t: { kind: CareKind; source: string; scope: { type: string } }): boolean {
  return t.source === "rule" && t.scope.type !== "equipment" && CATCH_UP_SKIPS.includes(t.kind);
}

/** Longest away date, days from today. */
export const AWAY_MAX_DAYS = 365;
export const AwaySchema = z.object({ until: z.iso.date() });

export const CATCH_UP_MAX = 500;
export const CatchUpSchema = z.object({
  skip: z.array(z.string().max(60)).min(1).max(CATCH_UP_MAX),
  at,
  seen_at,
});
export type CatchUpInput = z.infer<typeof CatchUpSchema>;
/** `gone`: asked for, but done, skipped or deleted meanwhile (left as it is). */
export type CatchUpResult = { group_id: string; skipped: string[]; gone: string[] };

export type CareState = "overdue" | "soon" | "ok" | "none";
export type CareStatus = {
  kind: CareKind;
  rule_id: string | null;
  every_days: number | null;
  learned: boolean;
  text: string | null;
  last_done: string | null;
  due: string | null;
  state: CareState;
  /** Not reminded for now: why, and the day it resumes when that is known. */
  paused: { reason: "settling" | "resting" | "display" | "empty" | "sensor_covered"; until: string | null } | null;
  /** A line about how to do it now ("Only when the top few cm are dry"). */
  hint: string | null;
  /** A pot node's readings decide this kind (MG design, Behaviour); absent when no pot node is attached. */
  watch?: WatchView;
};
/**
 * Is a pot node deciding a care kind? `schedule`: not now, the interval runs instead (soil, Kratky); `not_watched`:
 * not now and the type has no interval (hydroculture, water culture). `since`: last heard, when offline.
 * `source` "device": an external device's soil moisture decides a soil pot's watering instead (MQ); `node_id` and
 * `node_name` are then the device's id and name, and `reason` is only ever "offline" (quiet past its stale time,
 * `since` its last value). Absent: a pot node.
 */
export type WatchView = {
  state: "watched" | "schedule" | "not_watched";
  kind: CareKind;
  node_id: string;
  node_name: string | null;
  reason: "offline" | "uncalibrated" | "unverified" | "trigger_off" | null;
  since: string | null;
  source?: "node" | "device";
};
/** GET /api/care/not-watched: pots with a living plant whose node isn't watching and that have no interval. */
export type NotWatchedView = {
  system_id: string;
  name: string;
  room: string | null;
  node_id: string;
  node_name: string | null;
  reason: WatchView["reason"];
  since: string | null;
};
export type CareScopeRef = { type: UpkeepScope; id: string };
/** GET /api/care/status: a plant's own care, then its system's or vessel's. */
export type ScopeCareView = { scope: CareScopeRef & { name: string; system_type?: SystemType }; kinds: CareStatus[] };
/** GET /api/readings/latest: the newest value of each metric. */
export type LatestReading = {
  value: number;
  time: string;
  /** Display only (M2): where the newest value came from; node values never make tasks yet. */
  source?: "manual" | "node";
  node_id?: string;
  /** A node value older than three of its expected intervals. */
  stale?: boolean;
};
export type LatestReadings = Partial<Record<ReadingMetric, LatestReading>>;
/** GET /api/maintenance: one care log entry. */
export type MaintenanceEntry = {
  id: string;
  kind: CareKind;
  time: string;
  data: Record<string, unknown>;
  note: string | null;
};
/** A care log entry or reading just written, and the scope it went to. */
export type Logged = { id: string; time: string; scope: CareScopeRef };
export type RuleView = {
  id: string;
  scope_type: UpkeepScope;
  scope_id: string;
  kind: CareKind;
  every_days: number | null;
  learn: boolean;
  text: string | null;
  enabled: boolean;
  source: "template" | "user";
};
/** GET /api/care/summary, keyed "type:id": the most urgent care, how many are late, the last reading. */
export type CareSummary = Record<
  string,
  {
    worst: { kind: CareKind; text: string | null; state: CareState; due: string } | null;
    due_count: number;
    reading: { ph?: number; ec?: number; time: string } | null;
  }
>;
export type TaskView = {
  id: string;
  kind: CareKind;
  text: string | null;
  scope: { type: UpkeepScope; id: string; name: string; room: string };
  due: string;
  state: CareState;
  late_days: number;
  /** A line shown under the task: "about 3.5 L", "pH 6.8 · target 5.8–6.3". */
  hint: string | null;
  /** Top-ups: the suggested amount (the hint's number), to prefill the log. */
  litres: number | null;
  source: "rule" | "reading" | "one_off" | "heat";
  /** Rule tasks: the day it was last done, so a task just done (and back for its next turn) can show as done. */
  last_done?: string | null;
  /** A pot or vessel with exactly one living plant: that plant's name, so the task reads plant-first. */
  plant?: string | null;
  /** That plant's id, so its name can link to its page. */
  plant_id?: string | null;
  /** A system's type, so wording can follow the pot ("Check under the jar is dry"). */
  system_type?: SystemType | null;
  /** A plant at this scope is settling in (the first one, for a pot or vessel). */
  settling: { plant: string; day: number; days: number } | null;
};

/** Next due day: the interval after the later of last done and the anchor, pushed (never pulled) by a snooze. */
export function dueDate(o: {
  lastDone: string | null;
  anchor: string;
  everyDays: number;
  snoozedUntil: string | null;
}): string {
  const from = o.lastDone && o.lastDone > o.anchor ? o.lastDone : o.anchor;
  const due = addDays(from, o.everyDays);
  return o.snoozedUntil && o.snoozedUntil > due ? o.snoozedUntil : due;
}

/** UI design §7: overdue = due today or late; soon = within 2 d; ok = later; none = no reminder. */
export function careState(due: string | null, today: string): CareState {
  if (!due) return "none";
  const left = daysBetween(today, due);
  return left <= 0 ? "overdue" : left <= 2 ? "soon" : "ok";
}

const ALPHA = 0.3;

/** Interval learned from logged dates (04 §4a): EMA of the gaps, once there are at least three. */
export function learnedDays(doneDates: string[]): number | null {
  const days = [...new Set(doneDates)].sort();
  if (days.length < 4) return null;
  const gaps = days.slice(1).map((d, i) => daysBetween(days[i]!, d));
  const ema = gaps.slice(1).reduce((acc, g) => ALPHA * g + (1 - ALPHA) * acc, gaps[0]!);
  return Math.min(365, Math.max(1, Math.round(ema)));
}

// ------------------------------------------------------------------------------------- templates

export type TemplateRule = { kind: CareKind; every_days: number | null; learn?: true };
type TemplateFor =
  | { scope: "system"; type: SystemType; waterRisk: WaterRisk; soil?: { waterEvery?: number; fertilizeEvery?: number } }
  | { scope: "vessel"; kind: VesselKind };

const r = (kind: CareKind, every_days: number | null): TemplateRule => ({ kind, every_days });

/** Default rules per system type or vessel kind (04 §4a, design §5.7). */
export function templateRules(t: TemplateFor): TemplateRule[] {
  if (t.scope === "vessel") {
    if (t.kind === "cube_tray") return [r("mist", 1), r("check", 7)];
    // Fresh water is the care; a look happens then too, so no separate weekly check.
    if (t.kind === "jar" || t.kind === "glass" || t.kind === "vase") return [r("change_water", 5), r("check", null)];
    return [r("check", 7)];
  }
  const rules: TemplateRule[] = (() => {
    switch (t.type) {
      case "kratky":
        return [r("check", 7), r("top_up", 7), r("reservoir_change", 35), r("clean", null)];
      case "hydroculture":
        return [r("check", 6), r("flush", 35), r("top_up", null)];
      case "soil_pot":
        return [
          { kind: "water", every_days: t.soil?.waterEvery ?? 7, learn: true },
          r("fertilize", t.soil?.fertilizeEvery ?? 28),
          r("check", 14),
          r("rotate", 14),
          r("repot", null),
          r("prune", null),
          r("clean", null),
          r("wipe_leaves", null),
        ];
      case "water_culture":
        return [r("change_water", 7), r("top_up", null)];
      default: // dwc, and the M7 types when they arrive
        return [r("reading", 3), r("top_up", 3), r("reservoir_change", 14), r("calibrate", 21), r("clean", null)];
    }
  })();
  // WS-DET-09: trays checked every 2 d while no leak probe covers the system.
  if (t.waterRisk !== "none") rules.push(r("check_trays", 2));
  return rules;
}

// ---------------------------------------------------------------------------------------- targets

export function outOfRange(value: number, range: Range | undefined): boolean {
  return !!range && (value < range[0] || value > range[1]);
}

/** Shared reservoir targets: the overlap of its plants' ranges (07 §1a); undefined when there is none. */
export function intersectRanges(ranges: (Range | undefined)[]): Range | undefined {
  const given = ranges.filter((x): x is Range => !!x);
  if (!given.length) return undefined;
  const lo = Math.max(...given.map((x) => x[0]));
  const hi = Math.min(...given.map((x) => x[1]));
  return lo <= hi ? [lo, hi] : undefined;
}
