import { z } from "zod";
import type { VesselKind } from "./propagation.js";
import type { Range } from "./species.js";
import type { SystemType, WaterRisk } from "./systems.js";

/** Care scopes in v1. A system's reservoir is 1:1 with it, so reservoir care is scoped to the system (plan 3). */
export const CARE_SCOPES = ["system", "vessel", "plant"] as const;
export type CareScope = (typeof CARE_SCOPES)[number];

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
const scope = { scope_type: z.enum(CARE_SCOPES), scope_id: z.uuid() };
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
  .object({ ...scope, at, ...readingValues })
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

export const DoneSchema = z.object({
  at,
  data: CareDataSchema.optional(),
  reading: z
    .object(readingValues)
    .refine(someMetric, { message: "Give at least one of pH, EC or water temperature" })
    .optional(),
});
export type DoneInput = z.infer<typeof DoneSchema>;
export const SnoozeSchema = z.object({ days: z.number().int().min(1).max(30) });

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
};
export type CareScopeRef = { type: CareScope; id: string };
export type TaskView = {
  id: string;
  kind: CareKind;
  text: string | null;
  scope: { type: CareScope; id: string; name: string; room: string };
  due: string;
  state: CareState;
  late_days: number;
  hint: string | null;
  source: "rule" | "reading" | "one_off";
};

// ------------------------------------------------------------------------------- calendar days

const DAY = 86_400_000;
const toUtc = (d: string) => Date.parse(`${d}T00:00:00Z`);

/** "YYYY-MM-DD" plus n days. */
export const addDays = (d: string, n: number) => new Date(toUtc(d) + n * DAY).toISOString().slice(0, 10);
/** Whole days from a to b ("YYYY-MM-DD"). */
export const daysBetween = (a: string, b: string) => Math.round((toUtc(b) - toUtc(a)) / DAY);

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

/** Default rules per system type or vessel kind (04 §4a, design §5.7; plan 3 Global Constraints). */
export function templateRules(t: TemplateFor): TemplateRule[] {
  if (t.scope === "vessel") {
    if (t.kind === "cube_tray") return [r("mist", 1), r("check", 7)];
    if (t.kind === "jar" || t.kind === "glass") return [r("change_water", 5), r("check", 7)];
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
