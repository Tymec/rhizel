import {
  DRY_DEFAULT_PCT,
  type DryLevelView,
  effectiveProfile,
  type Profile,
  SETTINGS_DEFAULTS,
  type SoilMoistureView,
  type Species,
  type SpeciesStage,
  SUGGEST_AFTER,
  SUGGEST_GAP_PTS,
  SUGGEST_READ_BEFORE_MS,
} from "@rhizel/shared";
import { and, asc, desc, eq, isNull, sql } from "drizzle-orm";
import { clockNow } from "../clock.js";
import type { Executor } from "../db/client.js";
import { binding, placement, plant, plantStage, setting, site, species, system } from "../db/schema.js";
import { deviceSoil } from "../env/soilHooks.js";
import { watchedKinds } from "../nodes/watch.js";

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
type SoilPot = { systemId: string; nodeId: string; boundFrom: Date };
async function leadSoilPot(db: Executor, plantId: string): Promise<SoilPot | null> {
  const [r] = await db
    .select({ systemId: system.id, nodeId: binding.nodeId, boundFrom: binding.validFrom })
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
 * median, when it is 5 points or more from the level now. Only waterings and readings since the probe came to this
 * pot count, and only a reading from the day before the watering; readings from before the probe's latest
 * calibration or not calibrated never count.
 */
export async function drySuggestion(db: Executor, plantId: string, _now: Date): Promise<DrySuggestion | null> {
  if (!(await suggestionsOn(db))) return null;
  const pot = await leadSoilPot(db, plantId);
  if (!pot) return null;
  return suggestFor(db, plantId, pot);
}

async function suggestFor(db: Executor, plantId: string, pot: SoilPot): Promise<DrySuggestion | null> {
  const [p] = await db.select({ after: plant.drySuggestAfter }).from(plant).where(eq(plant.id, plantId));
  const after = p?.after ? sql`AND m.time > ${p.after.toISOString()}::timestamptz` : sql``;
  const from = pot.boundFrom.toISOString();
  const rows = (await db.execute(sql`
    SELECT r.value FROM maintenance m
    CROSS JOIN LATERAL (
      SELECT s.value FROM sample s
      WHERE s.node_id = ${pot.nodeId} AND s.entity_id = 'soil_moisture' AND s.quality = 'ok'
        AND s.time <= m.time - ${SUGGEST_READ_BEFORE_MS} * interval '1 millisecond'
        AND s.time >= m.time - interval '24 hours'
        AND s.time >= ${from}::timestamptz
        AND s.time > coalesce((SELECT max(c.time) FROM calibration c
                               WHERE c.node_id = ${pot.nodeId} AND c.entity_id = 'soil_moisture'), '-infinity')
      ORDER BY s.time DESC LIMIT 1) r
    WHERE m.kind = 'water' AND m.time >= ${from}::timestamptz ${after} AND (
      (m.scope_type = 'system' AND m.scope_id = ${pot.systemId})
      OR (m.scope_type = 'plant' AND m.scope_id IN (
        SELECT pl.plant_id FROM placement pl JOIN site st ON st.id = pl.site_id
        WHERE st.system_id = ${pot.systemId} AND pl.valid_to IS NULL)))
    ORDER BY m.time DESC
    LIMIT ${SUGGEST_AFTER}`)) as unknown as { value: number | null }[];
  const values = rows.map((r) => r.value).filter((v): v is number => v !== null);
  if (values.length < SUGGEST_AFTER) return null;
  const top = values.slice(0, SUGGEST_AFTER).sort((a, b) => a - b);
  const median = top[Math.floor(top.length / 2)]!;
  const current = (await dryLevel(db, plantId)).pct;
  if (Math.abs(median - current) < SUGGEST_GAP_PTS) return null;
  return { pct: Math.round(median), median_of: SUGGEST_AFTER };
}

/** Whether the plant leads a soil pot that a device's soil moisture reads (MQ). */
async function leadsDeviceSoilPot(db: Executor, plantId: string, now: Date): Promise<boolean> {
  const [r] = await db
    .select({ systemId: system.id })
    .from(placement)
    .innerJoin(site, eq(site.id, placement.siteId))
    .innerJoin(system, eq(system.id, site.systemId))
    .where(and(eq(placement.plantId, plantId), isNull(placement.validTo), eq(system.type, "soil_pot")))
    .limit(1);
  if (!r || !(await deviceSoil(db, now, [r.systemId])).has(r.systemId)) return false;
  return (await leadPlant(db, r.systemId)) === plantId;
}

/**
 * `plant.dry_level` of a plant view: null unless it leads a soil pot with a moisture probe, or one a device's soil
 * moisture reads (no suggestion then: those learn from a calibrated probe only). The suggestion is worked out only
 * for one plant's view (`suggest`); lists leave it null.
 */
export async function dryLevelView(
  db: Executor,
  plantId: string,
  suggest = false,
  now = clockNow(),
): Promise<DryLevelView | null> {
  const pot = await leadSoilPot(db, plantId);
  if (!pot)
    return (await leadsDeviceSoilPot(db, plantId, now)) ? { ...(await dryLevel(db, plantId)), suggestion: null } : null;
  return {
    ...(await dryLevel(db, plantId)),
    suggestion: suggest && (await suggestionsOn(db)) ? await suggestFor(db, plantId, pot) : null,
  };
}

/**
 * `plant.soil_moisture`: the soil pot the plant is in now (any plant in it, not only the lead), read by its bound
 * moisture probe or by an external device (MQ). The probe's reading is its newest since it came to this pot that
 * carries a moisture: ok or uncalibrated (calibrated is whether it was ok); a warming-up, stale or faulty one is passed
 * over, so a passing fault never reads as "Needs calibrating". A device's is its newest value, marked stale past its
 * stale time. The probe wins while it watches the pot or no fresh device reading is there, the same order care
 * follows (env/soilHooks `deviceWatchView`). Null when neither reads the pot.
 */
export async function soilMoistureView(
  db: Executor,
  plantId: string,
  now = clockNow(),
): Promise<SoilMoistureView | null> {
  const rows = (await db.execute(sql`
    SELECT s.id AS system_id, b.node_id, b.entity_id, e.unit, x.value, x.quality, x.time
    FROM placement pl
    JOIN site st ON st.id = pl.site_id
    JOIN system s ON s.id = st.system_id AND s.type = 'soil_pot'
    LEFT JOIN LATERAL (
      SELECT b.node_id, b.entity_id, b.valid_from FROM binding b
      WHERE b.target_type = 'system' AND b.target_id = s.id AND b.role = 'soil_moisture' AND b.valid_to IS NULL
      ORDER BY b.valid_from DESC LIMIT 1) b ON true
    LEFT JOIN entity e ON e.node_id = b.node_id AND e.entity_id = b.entity_id
    LEFT JOIN LATERAL (
      SELECT x.value, x.quality, x.time FROM sample x
      WHERE x.node_id = b.node_id AND x.entity_id = b.entity_id AND x.time >= b.valid_from
        AND x.quality IN ('ok', 'uncalibrated')
      ORDER BY x.time DESC LIMIT 1) x ON true
    WHERE pl.plant_id = ${plantId} AND pl.valid_to IS NULL
    LIMIT 1`)) as unknown as {
    system_id: string;
    node_id: string | null;
    entity_id: string | null;
    unit: string | null;
    value: number | null;
    quality: string | null;
    time: string | Date | null;
  }[];
  const r = rows[0];
  if (!r) return null;
  const device = (await deviceSoil(db, now, [r.system_id])).get(r.system_id);
  const probeWatches = r.node_id !== null && (await watchedKinds(db, now)).get(r.system_id)?.has("water") === true;
  if (r.node_id !== null && r.entity_id !== null && (probeWatches || !device?.fresh))
    return {
      value: r.value === null ? null : Number(r.value),
      unit: r.unit ?? "%",
      at: r.time ? new Date(r.time).toISOString() : null,
      calibrated: r.quality === "ok",
      source: "node",
      node_id: r.node_id,
      entity_id: r.entity_id,
      device_id: null,
      device_name: null,
      stale: false,
    };
  if (!device) return null;
  return {
    value: device.value,
    unit: "%",
    at: device.at.toISOString(),
    calibrated: null,
    source: "device",
    node_id: null,
    entity_id: null,
    device_id: device.deviceId,
    device_name: device.deviceName,
    stale: !device.fresh,
  };
}
