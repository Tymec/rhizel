import {
  DRY_DEFAULT_PCT,
  type DryLevelView,
  effectiveProfile,
  type Profile,
  SETTINGS_DEFAULTS,
  type Species,
  type SpeciesStage,
  SUGGEST_AFTER,
  SUGGEST_GAP_PTS,
  SUGGEST_READ_BEFORE_MS,
} from "@rhizel/shared";
import { and, asc, desc, eq, isNull, sql } from "drizzle-orm";
import type { Executor } from "../db/client.js";
import { binding, placement, plant, plantStage, setting, site, species, system } from "../db/schema.js";

/**
 * The plant a pot's dry level and watering interval come from: the living one placed earliest, ties by id
 * (MG design, Dry level). Null for an empty pot.
 */
export async function leadPlant(db: Executor, systemId: string): Promise<string | null> {
  const [p] = await db
    .select({ id: plant.id })
    .from(placement)
    .innerJoin(site, eq(site.id, placement.siteId))
    .innerJoin(plant, eq(plant.id, placement.plantId))
    .where(and(eq(site.systemId, systemId), isNull(placement.validTo), eq(plant.status, "alive")))
    .orderBy(asc(placement.validFrom), asc(plant.id))
    .limit(1);
  return p?.id ?? null;
}

export type DryLevel = { pct: number; source: "plant" | "species" | "default"; species_pct: number | null };

/** A plant's dry level for its current stage: its own override, else its species', else 30 %. */
export async function dryLevel(db: Executor, plantId: string): Promise<DryLevel> {
  const [p] = await db
    .select({ speciesId: plant.speciesId, overrides: plant.careOverrides })
    .from(plant)
    .where(eq(plant.id, plantId));
  if (!p) return { pct: DRY_DEFAULT_PCT, source: "default", species_pct: null };
  const [sp] = await db.select({ data: species.data }).from(species).where(eq(species.id, p.speciesId));
  const [st] = await db
    .select({ stage: plantStage.stage })
    .from(plantStage)
    .where(eq(plantStage.plantId, plantId))
    .orderBy(desc(plantStage.time))
    .limit(1);
  // Without a stage only the "default" profiles apply.
  const stage = (st?.stage ?? "default") as SpeciesStage;
  const overrides = (p.overrides ?? {}) as Record<string, Profile>;
  const speciesPct = sp ? (effectiveProfile(sp.data as Species, stage).dry_pct ?? null) : null;
  const ownPct = overrides[stage]?.dry_pct ?? overrides.default?.dry_pct;
  if (ownPct !== undefined) return { pct: ownPct, source: "plant", species_pct: speciesPct };
  if (speciesPct !== null) return { pct: speciesPct, source: "species", species_pct: speciesPct };
  return { pct: DRY_DEFAULT_PCT, source: "default", species_pct: null };
}

export type DrySuggestion = { pct: number; median_of: number };

/** The pot a plant leads (soil pot with a bound moisture probe), or null. */
async function leadSoilPot(db: Executor, plantId: string): Promise<{ systemId: string; nodeId: string } | null> {
  const [r] = await db
    .select({ systemId: system.id, nodeId: binding.nodeId })
    .from(placement)
    .innerJoin(site, eq(site.id, placement.siteId))
    .innerJoin(system, eq(system.id, site.systemId))
    .innerJoin(
      binding,
      and(
        eq(binding.targetType, "system"),
        eq(binding.targetId, system.id),
        eq(binding.role, "soil_moisture"),
        isNull(binding.validTo),
      ),
    )
    .where(and(eq(placement.plantId, plantId), isNull(placement.validTo), eq(system.type, "soil_pot")))
    .limit(1);
  if (!r || (await leadPlant(db, r.systemId)) !== plantId) return null;
  return r;
}

async function suggestionsOn(db: Executor): Promise<boolean> {
  const [r] = await db.select({ value: setting.value }).from(setting).where(eq(setting.key, "suggest_dry_levels"));
  return r ? r.value !== false : SETTINGS_DEFAULTS.suggest_dry_levels;
}

/**
 * A new dry level learned from the pot's readings just before its last 5 waterings (after the last answer): the
 * median, when it is 5 points or more from the level now. Readings from before the probe's latest calibration or
 * not calibrated never count.
 */
export async function drySuggestion(db: Executor, plantId: string, _now: Date): Promise<DrySuggestion | null> {
  if (!(await suggestionsOn(db))) return null;
  const pot = await leadSoilPot(db, plantId);
  if (!pot) return null;
  return suggestFor(db, plantId, pot);
}

async function suggestFor(
  db: Executor,
  plantId: string,
  pot: { systemId: string; nodeId: string },
): Promise<DrySuggestion | null> {
  const [p] = await db.select({ after: plant.drySuggestAfter }).from(plant).where(eq(plant.id, plantId));
  const after = p?.after ? sql`AND m.time > ${p.after.toISOString()}::timestamptz` : sql``;
  const rows = (await db.execute(sql`
    SELECT (SELECT s.value FROM sample s
            WHERE s.node_id = ${pot.nodeId} AND s.entity_id = 'soil_moisture' AND s.quality = 'ok'
              AND s.time <= m.time - ${SUGGEST_READ_BEFORE_MS} * interval '1 millisecond'
              AND s.time > coalesce((SELECT max(c.time) FROM calibration c
                                     WHERE c.node_id = ${pot.nodeId} AND c.entity_id = 'soil_moisture'), '-infinity')
            ORDER BY s.time DESC LIMIT 1) AS value
    FROM maintenance m
    WHERE m.kind = 'water' ${after} AND (
      (m.scope_type = 'system' AND m.scope_id = ${pot.systemId})
      OR (m.scope_type = 'plant' AND m.scope_id IN (
        SELECT pl.plant_id FROM placement pl JOIN site st ON st.id = pl.site_id
        WHERE st.system_id = ${pot.systemId} AND pl.valid_to IS NULL)))
    ORDER BY m.time DESC`)) as unknown as { value: number | null }[];
  const values = rows.map((r) => r.value).filter((v): v is number => v !== null);
  if (values.length < SUGGEST_AFTER) return null;
  const top = values.slice(0, SUGGEST_AFTER).sort((a, b) => a - b);
  const median = top[Math.floor(top.length / 2)]!;
  const current = (await dryLevel(db, plantId)).pct;
  if (Math.abs(median - current) < SUGGEST_GAP_PTS) return null;
  return { pct: Math.round(median), median_of: SUGGEST_AFTER };
}

/** `plant.dry_level` of a plant view: null unless it leads a soil pot with a moisture probe. */
export async function dryLevelView(db: Executor, plantId: string): Promise<DryLevelView | null> {
  const pot = await leadSoilPot(db, plantId);
  if (!pot) return null;
  return {
    ...(await dryLevel(db, plantId)),
    suggestion: (await suggestionsOn(db)) ? await suggestFor(db, plantId, pot) : null,
  };
}
