import {
  effectiveProfile,
  intersectRanges,
  type Limits,
  type Range,
  type Species,
  type SpeciesStage,
  type SystemTargetView,
  TARGET_METRICS,
  type TargetMetric,
  type TargetsPut,
  WATER_DEFAULT,
  WATER_METRICS,
} from "@rhizel/shared";
import { and, desc, eq, inArray, isNull, ne } from "drizzle-orm";
import { changes, placeOf, record } from "../activity/record.js";
import { clockNow } from "../clock.js";
import type { Executor } from "../db/client.js";
import { placement, plant, plantStage, reservoir, site, species, system, target } from "../db/schema.js";
import { ConflictError, NotFoundError } from "../errors.js";

type PlantRanges = Partial<Record<"ph" | "ec" | "water_c" | "humidity_pct", Range>>;

/** The overlap of the effective profiles of the living plants in these systems (07 §1a). */
async function plantRanges(db: Executor, systemIds: string[]): Promise<PlantRanges> {
  if (!systemIds.length) return {};
  const plants = await db
    .select({ id: plant.id, speciesId: plant.speciesId, overrides: plant.careOverrides })
    .from(placement)
    .innerJoin(site, eq(site.id, placement.siteId))
    .innerJoin(plant, eq(plant.id, placement.plantId))
    .where(and(inArray(site.systemId, systemIds), isNull(placement.validTo), eq(plant.status, "alive")));
  if (!plants.length) return {};
  const sp = await db
    .select()
    .from(species)
    .where(inArray(species.id, [...new Set(plants.map((p) => p.speciesId))]));
  const stages = await db
    .selectDistinctOn([plantStage.plantId], { plantId: plantStage.plantId, stage: plantStage.stage })
    .from(plantStage)
    .where(
      inArray(
        plantStage.plantId,
        plants.map((p) => p.id),
      ),
    )
    .orderBy(plantStage.plantId, desc(plantStage.time));
  const profiles = plants.map((p) => {
    const data = sp.find((s) => s.id === p.speciesId)?.data as Species | undefined;
    const stage = stages.find((s) => s.plantId === p.id)?.stage as SpeciesStage | undefined;
    return data && stage ? effectiveProfile(data, stage, (p.overrides ?? {}) as Record<string, never>) : {};
  });
  const out: PlantRanges = {};
  for (const m of ["ph", "ec", "water_c", "humidity_pct"] as const) {
    const r = intersectRanges(profiles.map((p) => (p as Partial<Record<typeof m, Range>>)[m]));
    if (r) out[m] = r;
  }
  return out;
}

type WaterScope = { reservoirId: string | null; ownerSystemId: string; systemIds: string[] };

/**
 * Where a system's water metrics live: the reservoir its spots drink from (possibly another system's, a rack on
 * one tank), the system that owns it, and every live system sharing it. No reservoir: the system alone.
 */
async function waterScope(db: Executor, systemId: string): Promise<WaterScope> {
  const [viaSite] = await db
    .select({ id: reservoir.id, systemId: reservoir.systemId })
    .from(site)
    .innerJoin(reservoir, eq(reservoir.id, site.reservoirId))
    .where(and(eq(site.systemId, systemId), eq(site.status, "active")))
    .limit(1);
  const [own] = viaSite
    ? [viaSite]
    : await db
        .select({ id: reservoir.id, systemId: reservoir.systemId })
        .from(reservoir)
        .where(eq(reservoir.systemId, systemId))
        .limit(1);
  if (!own) return { reservoirId: null, ownerSystemId: systemId, systemIds: [systemId] };
  const sharing = await db
    .selectDistinct({ id: site.systemId })
    .from(site)
    .innerJoin(system, eq(system.id, site.systemId))
    .where(and(eq(site.reservoirId, own.id), eq(site.status, "active"), ne(system.status, "retired")));
  const ids = [...new Set([own.systemId, ...sharing.map((s) => s.id)])];
  return { reservoirId: own.id, ownerSystemId: own.systemId, systemIds: ids };
}

const isWater = (m: TargetMetric) => WATER_METRICS.includes(m);

type TargetRow = typeof target.$inferSelect;
const rowLimits = (r: TargetRow): Limits => ({
  ...(r.min !== null && { min: r.min }),
  ...(r.max !== null && { max: r.max }),
  ...(r.critMin !== null && { crit_min: r.critMin }),
  ...(r.critMax !== null && { crit_max: r.critMax }),
});

export type Effective = {
  limits: Limits;
  from: SystemTargetView["from"];
  band: Range | null;
  /** The system whose target row applies (the reservoir's own system for water metrics). */
  ownerSystemId: string;
};

/**
 * Pots whose water sits in a stone bed or a jar, not a reservoir the grower can chill or heat: the built-in water
 * temperature limits would alert on every warm room, so only the grower's own target alerts (MG). Kratky keeps them.
 */
const NO_BUILT_IN_WATER_C: readonly string[] = ["hydroculture", "water_culture"];

async function systemType(db: Executor, id: string): Promise<string | null> {
  const [s] = await db.select({ type: system.type }).from(system).where(eq(system.id, id));
  return s?.type ?? null;
}

function effective(
  metric: TargetMetric,
  row: TargetRow | undefined,
  plants: PlantRanges,
  owner: string,
  ownerType: string | null,
): Effective {
  const band = metric === "air_c" ? null : (plants[metric] ?? null);
  if (row) return { limits: rowLimits(row), from: "yours", band, ownerSystemId: owner };
  if (metric === "water_c" && !NO_BUILT_IN_WATER_C.includes(ownerType ?? ""))
    return { limits: { ...WATER_DEFAULT }, from: "built_in", band, ownerSystemId: owner };
  // Humidity from the plants only draws the chart band: a heated room is outside most houseplants' range for months,
  // so only the grower's own humidity target raises alerts. Water chemistry stays as built.
  if (band && metric !== "humidity_pct")
    return { limits: { min: band[0], max: band[1] }, from: "plants", band, ownerSystemId: owner };
  return { limits: {}, from: "none", band, ownerSystemId: owner };
}

/**
 * One metric's limits for a system: the grower's, else the plants' overlap (not for humidity), else the built-in
 * water ones.
 */
export async function effectiveLimits(db: Executor, systemId: string, metric: TargetMetric): Promise<Effective> {
  const scope = isWater(metric) ? await waterScope(db, systemId) : null;
  const owner = scope?.ownerSystemId ?? systemId;
  const [row] = await db
    .select()
    .from(target)
    .where(and(eq(target.systemId, owner), eq(target.metric, metric)));
  const ownerType = metric === "water_c" && !row ? await systemType(db, owner) : null;
  return effective(metric, row, await plantRanges(db, scope?.systemIds ?? [systemId]), owner, ownerType);
}

async function systemName(db: Executor, id: string): Promise<string> {
  const [s] = await db.select({ name: system.name }).from(system).where(eq(system.id, id));
  if (!s) throw new NotFoundError("No such system");
  return s.name;
}

/** Every metric's targets for the system page and assistants. */
export async function listTargets(db: Executor, systemId: string): Promise<SystemTargetView[]> {
  await systemName(db, systemId);
  const scope = await waterScope(db, systemId);
  const [ownRows, ownerRows, ownPlants, waterPlants, ownerType] = await Promise.all([
    db.select().from(target).where(eq(target.systemId, systemId)),
    db.select().from(target).where(eq(target.systemId, scope.ownerSystemId)),
    plantRanges(db, [systemId]),
    plantRanges(db, scope.systemIds),
    systemType(db, scope.ownerSystemId),
  ]);
  const shared = scope.ownerSystemId !== systemId;
  const setOn = shared ? { system_id: scope.ownerSystemId, name: await systemName(db, scope.ownerSystemId) } : null;
  return TARGET_METRICS.map((metric) => {
    const water = isWater(metric);
    const e = effective(
      metric,
      (water ? ownerRows : ownRows).find((r) => r.metric === metric),
      water ? waterPlants : ownPlants,
      water ? scope.ownerSystemId : systemId,
      ownerType,
    );
    return { metric, limits: e.limits, from: e.from, plants: e.band, set_on: water ? setOn : null };
  });
}

/** The grower's targets; null puts a metric back to the plants' range. Water metrics are set on the reservoir's system. */
export async function putTargets(db: Executor, systemId: string, body: TargetsPut): Promise<void> {
  const label = await systemName(db, systemId);
  const scope = await waterScope(db, systemId);
  for (const metric of TARGET_METRICS) {
    const input = body[metric];
    if (input === undefined) continue;
    if (isWater(metric) && scope.ownerSystemId !== systemId)
      throw new ConflictError(
        `Water targets are set on ${await systemName(db, scope.ownerSystemId)}: this system shares its reservoir.`,
      );
    const where = and(eq(target.systemId, systemId), eq(target.metric, metric));
    const [old] = await db.select().from(target).where(where);
    const at = {
      target: { type: "system" as const, id: systemId, label },
      placeId: await placeOf(db, { type: "system", id: systemId }),
    };
    // No limits at all is the same as going back (an empty water °C target would switch its alerts off).
    const empty = input !== null && [input.min, input.max, input.crit_min, input.crit_max].every((v) => v == null);
    if (input === null || empty) {
      if (!old) continue;
      await db.delete(target).where(where);
      await record(db, { action: "target.reset", ...at, data: { metric, was: rowLimits(old) } });
      continue;
    }
    if (!input) continue;
    const next = {
      min: input.min ?? null,
      max: input.max ?? null,
      critMin: input.crit_min ?? null,
      critMax: input.crit_max ?? null,
    };
    const before = old ?? { min: null, max: null, critMin: null, critMax: null };
    const diff = changes(before, next, ["min", "max", "critMin", "critMax"]);
    if (old && !diff) continue;
    await db
      .insert(target)
      .values({ systemId, metric, ...next, updatedAt: clockNow() })
      .onConflictDoUpdate({ target: [target.systemId, target.metric], set: { ...next, updatedAt: clockNow() } });
    await record(db, { action: "target.set", ...at, data: { metric, changes: diff ?? {} } });
  }
}
