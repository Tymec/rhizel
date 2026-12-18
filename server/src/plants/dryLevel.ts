import { DRY_DEFAULT_PCT, effectiveProfile, type Profile, type Species, type SpeciesStage } from "@rhizel/shared";
import { and, asc, desc, eq, isNull } from "drizzle-orm";
import type { Executor } from "../db/client.js";
import { placement, plant, plantStage, site, species } from "../db/schema.js";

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
