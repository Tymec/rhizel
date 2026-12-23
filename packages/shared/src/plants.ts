import { z } from "zod";
import { aliasesField } from "./aliases.js";
import type { GearBadge, HeatedBy } from "./gear.js";
import { UsesSchema } from "./gear.js";
import type { DryLevelView, SoilMoistureView } from "./potNode.js";
import { type Profile, ProfileSchema, SPECIES_STAGES, type Species, type SpeciesStage } from "./species.js";

export const PLANT_ORIGINS = ["seed", "cutting", "division", "bought"] as const;
export type PlantOrigin = (typeof PLANT_ORIGINS)[number];
export const PLANT_STATUSES = ["alive", "dead", "given_away", "composted", "lost", "divided"] as const;
export type PlantStatus = (typeof PLANT_STATUSES)[number];
/** `divided`: the plant was split into new plants (they point back with `parent_plant_id`). */
export const END_STATUSES = ["dead", "given_away", "composted", "lost", "divided"] as const satisfies readonly Exclude<
  PlantStatus,
  "alive"
>[];
export type EndStatus = (typeof END_STATUSES)[number];
/** `display`: kept for looks (a leaf in a jar, a sealed terrarium): no stages, feeding or harvests. */
export const PLANT_TRACKING = ["full", "display"] as const;
export type PlantTracking = (typeof PLANT_TRACKING)[number];
/** Why a plant is settling in. */
export const RECOVERY_REASONS = ["repot", "division", "cutting", "medium_change", "manual"] as const;
export type RecoveryReason = (typeof RECOVERY_REASONS)[number];
/** Settling-in length when neither the species nor the plant sets `recovery_days`. */
export const DEFAULT_RECOVERY_DAYS = 21;
/** States that change a plant's care for a while (design: care modifiers). */
export const CARE_MODIFIERS = ["settling", "resting", "display"] as const;
export type CareModifierKind = (typeof CARE_MODIFIERS)[number];
export const HEALTH_KINDS = ["pest", "disease", "deficiency", "damage", "other"] as const;
export type HealthKind = (typeof HEALTH_KINDS)[number];
export const HEALTH_SEVERITIES = ["low", "medium", "high"] as const;
export type HealthSeverity = (typeof HEALTH_SEVERITIES)[number];

/** `YYYY-MM-DD` that is a real calendar date, years 1900–2199 (the database has no year 0). */
export const DateSchema = z
  .string()
  .regex(/^(19|2[01])\d{2}-\d{2}-\d{2}$/, "Use YYYY-MM-DD")
  .refine((s) => {
    const d = new Date(`${s}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
  }, "Not a real date");
/** ISO 8601 with an offset. */
export const TimeSchema = z.iso.datetime({ offset: true });

export const PLACEMENT_TARGET_TYPES = ["site", "vessel"] as const;
export const PlacementTargetSchema = z.object({ type: z.enum(PLACEMENT_TARGET_TYPES), id: z.uuid() });
export type PlacementTarget = z.infer<typeof PlacementTargetSchema>;

const name = z.string().trim().min(1).max(80);
const note = z.string().max(5000);

/** The short add: the plant gets its own pot (or jar) named after it, in a room that exists or is made now. */
export const NewHomeSchema = z
  .object({
    kind: z.enum(["soil_pot", "water_culture"]),
    location_id: z.uuid().optional(),
    room_name: z.string().trim().min(1).max(80).optional(),
  })
  .refine((h) => (h.location_id === undefined) !== (h.room_name === undefined), {
    message: "Pick a room or name a new one",
  });
export type NewHome = z.infer<typeof NewHomeSchema>;

export const PlantInputSchema = z
  .object({
    name,
    species_id: z.string().min(1),
    cultivar: z.string().trim().max(80).optional(),
    origin: z.enum(PLANT_ORIGINS),
    origin_batch_id: z.uuid().optional(),
    parent_plant_id: z.uuid().optional(),
    acquired_at: DateSchema.optional(),
    stage: z.enum(SPECIES_STAGES).optional(),
    target: PlacementTargetSchema.nullable().optional(),
    notes: z.string().max(5000).optional(),
    tracking: z.enum(PLANT_TRACKING).optional(),
    /** Start a settling-in period on the acquired date. Default: on for a division (full tracking), else off. */
    settling_in: z.boolean().optional(),
    /** The wishlist entry this plant fulfils; it moves to Got. */
    wish_id: z.uuid().optional(),
    /** Instead of a target: make a pot or jar for this plant (named after it) in a room. */
    new_home: NewHomeSchema.optional(),
    ...aliasesField,
  })
  .refine((p) => !(p.new_home && p.target), { message: "Give a place or a new home, not both", path: ["new_home"] });
export type PlantInput = z.infer<typeof PlantInputSchema>;

export const PlantPatchSchema = z.object({
  name: name.optional(),
  cultivar: z.string().trim().max(80).nullable().optional(),
  species_id: z.string().min(1).optional(),
  care_overrides: z.record(z.string(), ProfileSchema).optional(),
  acquired_at: DateSchema.optional(),
  /** The plant it was divided from or cut from; null clears it. */
  parent_plant_id: z.uuid().nullable().optional(),
  tracking: z.enum(PLANT_TRACKING).optional(),
  ...aliasesField,
});
export type PlantPatch = z.infer<typeof PlantPatchSchema>;

export const PlantQuerySchema = z.object({
  location_id: z.uuid().optional(),
  system_id: z.uuid().optional(),
  vessel_id: z.uuid().optional(),
  species_id: z.string().optional(),
  /** Default `alive`; `all` for every status. */
  status: z.enum([...PLANT_STATUSES, "all"]).optional(),
});
export type PlantQuery = z.infer<typeof PlantQuerySchema>;

/** POST /api/plants/:id/recovery: start (or lengthen) settling in, add days, or end it now. */
export const RecoveryInputSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("start"),
    at: TimeSchema.optional(),
    days: z.number().int().min(1).max(180).optional(),
  }),
  z.object({
    action: z.literal("extend"),
    days: z.number().int().min(1).max(180).optional(),
    /** A new last day instead of adding days. */
    until: DateSchema.optional(),
  }),
  z.object({ action: z.literal("end"), at: TimeSchema.optional() }),
]);
export type RecoveryInput = z.infer<typeof RecoveryInputSchema>;

export const MoveSchema = z.object({ target: PlacementTargetSchema.nullable(), at: TimeSchema.optional() });
export const StageSchema = z.object({ stage: z.enum(SPECIES_STAGES), at: TimeSchema.optional() });
export const EndSchema = z.object({
  status: z.enum(END_STATUSES),
  at: TimeSchema.optional(),
  reason: z.string().max(500).optional(),
});

export const BringBackSchema = z
  .object({
    /** Where it goes; null or left out: not placed yet. */
    target: PlacementTargetSchema.nullable().optional(),
    /** Exact undo of the ending: the same place and the issues ending resolved open again. Takes no target. */
    undo: z.boolean().optional(),
  })
  .refine((b) => !(b.undo && b.target !== undefined), { message: "Undo takes no place", path: ["target"] });
export type BringBackInput = z.infer<typeof BringBackSchema>;

/** What the plant's place was when it ended, for the Bring back choice. */
export type BringBackOptions = {
  old_place: {
    target: PlacementTarget;
    /** The system's or vessel's name, with the spot in a grid. */
    label: string;
    /** Who is there now, so it can't go back there. */
    taken_by: string | null;
    /** It was removed, or archived or retired and used again since. */
    gone: boolean;
    /** It was archived or retired when it emptied and comes back with the plant. */
    revives: boolean;
  } | null;
};

const harvestFields = {
  at: TimeSchema.optional(),
  count: z.number().int().positive().optional(),
  weight_g: z.number().positive().optional(),
  /** Weight of each fruit in grams. When given, count and weight_g are derived from it. */
  fruits_g: z.array(z.number().positive().max(100_000)).min(1).max(500, "At most 500 fruits per harvest").optional(),
  quality: z.number().int().min(1).max(5).optional(),
  note: note.optional(),
  /** What the harvest was worth, in minor units, overriding the market price; null clears it. */
  value_minor: z.number().int().min(0).nullable().optional(),
};
export const HarvestInputSchema = z
  .object(harvestFields)
  .refine((h) => h.count !== undefined || h.weight_g !== undefined || h.fruits_g !== undefined, {
    message: "Enter a count or a weight",
    path: ["count"],
  });
export type HarvestInput = z.infer<typeof HarvestInputSchema>;
export const HarvestPatchSchema = z.object(harvestFields);
export type HarvestPatch = z.infer<typeof HarvestPatchSchema>;

export const HealthIssueInputSchema = z.object({
  kind: z.enum(HEALTH_KINDS),
  name,
  severity: z.enum(HEALTH_SEVERITIES),
  started_at: TimeSchema.optional(),
  note: note.optional(),
});
/** Correcting an issue entered wrong (a start that was earlier, a better name). */
export const HealthIssuePatchSchema = z.object({
  kind: z.enum(HEALTH_KINDS).optional(),
  name: name.optional(),
  severity: z.enum(HEALTH_SEVERITIES).optional(),
  started_at: TimeSchema.optional(),
  note: note.nullable().optional(),
});
export type HealthIssuePatch = z.infer<typeof HealthIssuePatchSchema>;
export const TreatmentInputSchema = z.object({
  at: TimeSchema.optional(),
  what: z.string().trim().min(1).max(200),
  note: note.optional(),
  uses: UsesSchema.optional(),
});
export const ResolveSchema = z.object({ at: TimeSchema.optional() });
export const HealthScoreInputSchema = z.object({ score: z.number().int().min(1).max(5), at: TimeSchema.optional() });
export type HealthScoreInput = z.infer<typeof HealthScoreInputSchema>;
export const HealthScorePatchSchema = HealthScoreInputSchema.partial();
export type HealthScorePatch = z.infer<typeof HealthScorePatchSchema>;
/** `id`: a note made offline picks its own, so a photo queued on it can name its owner before either syncs. */
export const JournalInputSchema = z.object({
  id: z.uuid().optional(),
  at: TimeSchema.optional(),
  text: z.string().trim().min(1).max(5000),
});
export const JournalPatchSchema = JournalInputSchema.omit({ id: true }).partial();

/**
 * Seed → germinating, cutting → rooting, bought/division → the chosen stage, else an established one
 * (vegetative or growing, else the last stage before those that only young plants have passed).
 * Falls back to the species' first stage.
 */
export function startingStage(
  species: { stages: readonly SpeciesStage[] },
  origin: PlantOrigin,
  chosen?: SpeciesStage,
): SpeciesStage {
  const byOrigin: Partial<Record<PlantOrigin, SpeciesStage>> = { seed: "germinating", cutting: "rooting" };
  const preferred = chosen ?? byOrigin[origin];
  if (preferred && species.stages.includes(preferred)) return preferred;
  if (!chosen && (origin === "bought" || origin === "division")) {
    const grown = species.stages.find((s) => s === "vegetative" || s === "growing");
    if (grown) return grown;
    const young: readonly SpeciesStage[] = ["germinating", "rooting"];
    const past = species.stages.find((s) => !young.includes(s));
    if (past) return past;
  }
  return species.stages[0]!;
}

/** Weeks from the first harvest to `until` (now, or the plant's end), counting the first week; at least 1. */
export function harvestWeeks(firstHarvest: string | null, until: string): number {
  if (!firstHarvest) return 1;
  const days = (Date.parse(until) - Date.parse(firstHarvest)) / 86_400_000;
  return Math.max(1, Math.floor(days / 7) + 1);
}

/** Shallow merge: species default, species stage, overrides default, overrides stage. */
export function effectiveProfile(
  species: Pick<Species, "profiles">,
  stage: SpeciesStage,
  overrides: Record<string, Profile> = {},
): Profile {
  return { ...species.profiles.default, ...species.profiles[stage], ...overrides.default, ...overrides[stage] };
}

/** ISO 8601 week `YYYY-Www` of a UTC date (the week belongs to the year of its Thursday). */
export function isoWeek(d: Date): string {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const year = t.getUTCFullYear();
  const week = Math.ceil(((t.getTime() - Date.UTC(year, 0, 1)) / 86_400_000 + 1) / 7);
  return `${year}-W${String(week).padStart(2, "0")}`;
}

/**
 * The `n` ISO weeks ending with `now`'s week, oldest first, with grams per week (0 for weeks without a harvest),
 * for the harvest bar chart (UI design §11.1). `label` is "W47".
 */
export function lastWeeks(
  perWeek: { week: string; weight_g: number }[],
  now: Date,
  n: number,
): { week: string; label: string; weight_g: number }[] {
  const grams = new Map(perWeek.map((w) => [w.week, w.weight_g]));
  return Array.from({ length: n }, (_, i) => {
    const week = isoWeek(new Date(now.getTime() - (n - 1 - i) * 7 * 86_400_000));
    return { week, label: `W${Number(week.slice(-2))}`, weight_g: grams.get(week) ?? 0 };
  });
}

export type HarvestStats = {
  harvests: number;
  total_count: number;
  total_weight_g: number;
  best_g: number | null;
  worst_g: number | null;
  average_g: number | null;
  per_week: { week: string; count: number; weight_g: number }[];
  biggest_fruit_g: number | null;
  smallest_fruit_g: number | null;
  average_fruit_g: number | null;
};

/** GET /api/plants/:id/harvests: one harvest; `record` marks a new biggest fruit. */
export type HarvestView = {
  id: string;
  time: string;
  count: number | null;
  weight_g: number | null;
  fruits_g: number[] | null;
  quality: number | null;
  note: string | null;
  record: boolean;
  /** What it was worth, in minor units: the grower's figure, else from the market price on its day. */
  value_minor: number | null;
  value_from: "override" | "per_kg" | "per_piece" | null;
  /** The grower's own figure, when they set one. */
  override_minor: number | null;
};
export type HarvestList = { harvests: HarvestView[]; stats: HarvestStats };
/** GET /api/plants/:id/health-issues: open ones first, each with its treatments. */
export type HealthIssueView = {
  id: string;
  kind: string;
  name: string;
  severity: string;
  started_at: string;
  resolved_at: string | null;
  note: string | null;
  treatments: { id: string; time: string; what: string; note: string | null }[];
};
/** A move or end: the plant now, and the vessel it left if that vessel is now empty. */
export type MoveResult = { plant: PlantView; emptied_vessel: { id: string; name: string } | null };

type HarvestLike = { time: string; count: number | null; weight_g: number | null; fruits_g?: number[] | null };

export function harvestStats(h: HarvestLike[]): HarvestStats {
  const fruits = h.flatMap((x) => x.fruits_g ?? []);
  const both = h.filter((x) => x.count && x.weight_g !== null);
  const bothCount = both.reduce((a, x) => a + (x.count ?? 0), 0);
  const weights = h.map((x) => x.weight_g).filter((w): w is number => w !== null);
  const weeks = new Map<string, { week: string; count: number; weight_g: number }>();
  for (const x of h) {
    const week = isoWeek(new Date(x.time));
    const w = weeks.get(week) ?? { week, count: 0, weight_g: 0 };
    w.count += x.count ?? 0;
    w.weight_g += x.weight_g ?? 0;
    weeks.set(week, w);
  }
  const total_weight_g = weights.reduce((a, b) => a + b, 0);
  return {
    harvests: h.length,
    total_count: h.reduce((a, x) => a + (x.count ?? 0), 0),
    total_weight_g,
    best_g: weights.length ? Math.max(...weights) : null,
    worst_g: weights.length ? Math.min(...weights) : null,
    average_g: weights.length ? total_weight_g / weights.length : null,
    per_week: [...weeks.values()].sort((a, b) => a.week.localeCompare(b.week)),
    biggest_fruit_g: fruits.length ? Math.max(...fruits) : null,
    smallest_fruit_g: fruits.length ? Math.min(...fruits) : null,
    average_fruit_g: fruits.length
      ? fruits.reduce((a, b) => a + b, 0) / fruits.length
      : bothCount
        ? both.reduce((a, x) => a + (x.weight_g ?? 0), 0) / bothCount
        : null,
  };
}

/** Harvests whose biggest fruit beats every earlier fruit of the plant (strictly), in time order. */
export function recordHarvestIds(h: { id: string; time: string; fruits_g?: number[] | null }[]): Set<string> {
  const ids = new Set<string>();
  let best = -Infinity;
  for (const x of [...h].sort((a, b) => a.time.localeCompare(b.time))) {
    if (!x.fruits_g?.length) continue;
    const top = Math.max(...x.fruits_g);
    if (top > best) {
      ids.add(x.id);
      best = top;
    }
  }
  return ids;
}

export type PlantPlacement =
  | {
      type: "site";
      site_id: string;
      site_key: string;
      system_id: string;
      system_name: string;
      location_id: string;
      /** The area its system stands in. */
      area_id: string | null;
      area_name: string | null;
      since: string;
    }
  | {
      type: "vessel";
      vessel_id: string;
      vessel_name: string;
      location_id: string;
      area_id: string | null;
      area_name: string | null;
      since: string;
    };

export type PlantView = {
  id: string;
  name: string;
  species: { id: string; common: string; latin: string | null };
  cultivar: string | null;
  origin: PlantOrigin;
  origin_batch_id: string | null;
  parent_plant_id: string | null;
  acquired_at: string;
  status: PlantStatus;
  ended_at: string | null;
  end_reason: string | null;
  care_overrides: Record<string, Profile>;
  stage: { stage: SpeciesStage; since: string };
  placement: PlantPlacement | null;
  photo_thumb: string | null;
  aliases: string[];
  /** The heater that warms it (its own pick, its pot or its system), when one does. */
  heated?: HeatedBy | null;
  /** The equipment reaching it now, for the gear icons (absent in data cached from an older server). */
  gear?: GearBadge[];
  /** Unresolved health issues (plant rows show a badge). */
  open_issues: number;
  /** The plant it came from (a division or cutting), even when that plant has ended. */
  parent: PlantParent | null;
  /** Plants that name this one as their parent. */
  children: number;
  tracking: PlantTracking;
  /** The settling-in period running now. */
  recovery: PlantRecovery | null;
  /** What changes its care now: settling in, resting (stage dormant), display. */
  modifiers: CareModifierKind[];
  /** The last repot logged on the plant or its pot. */
  last_repot: string | null;
  /** Its dry level and a suggested change; null unless it is the lead plant of a soil pot with a moisture probe. */
  dry_level: DryLevelView | null;
  /** The pot's newest soil moisture reading; only in one plant's view (lists leave it null). */
  soil_moisture: SoilMoistureView | null;
};
export type PlantRecovery = {
  started_at: string;
  ends_at: string;
  /** Day of the period, 1 on the day it started. */
  day: number;
  days: number;
  reason: RecoveryReason;
};
export type PlantParent = {
  id: string;
  name: string;
  status: PlantStatus;
  acquired_at: string;
  ended_at: string | null;
};

export const TIMELINE_KINDS = [
  "stage",
  "placement",
  "journal",
  "health_issue",
  "treatment",
  "health_resolved",
  "health_score",
  "harvest",
  "photo",
  "ended",
  "brought_back",
  "system_log",
  /** A node attached to the system came online, went offline, applied its config … (M2). */
  "node_event",
  /** A sensor alert on the system opened or cleared (M5a). */
  "alert",
  "maintenance",
  "reading",
  "recovery_start",
  "recovery_end",
  /** A seedling's graduation, shown when its seed batch has notes to point at. */
  "graduated",
] as const;
export type TimelineEvent = {
  id: string;
  time: string;
  kind: (typeof TIMELINE_KINDS)[number];
  data: Record<string, unknown>;
};
