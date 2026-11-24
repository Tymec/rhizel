import {
  type EndStatus,
  type PlacementTarget,
  type PlantInput,
  type PlantPatch,
  type PlantPlacement,
  type PlantQuery,
  type PlantView,
  type Profile,
  type Species,
  type SpeciesStage,
  startingStage,
} from "@hydrocore/shared";
import { and, asc, count, desc, eq, inArray, isNull, ne, type SQL, sql } from "drizzle-orm";
import { changes, placeOf, record } from "../activity/record.js";
import type { Db } from "../db/client.js";
import {
  healthIssue,
  journalEntry,
  photo,
  placement,
  plant,
  plantStage,
  seedBatch,
  site,
  species,
  system,
  vessel,
} from "../db/schema.js";
import { ConflictError, HttpError, NotFoundError } from "../errors.js";
import { assertPlaceable } from "../places/occupancy.js";
import type { Executor, Tx } from "../places/service.js";

type PlantRow = typeof plant.$inferSelect;
export type EmptiedVessel = { id: string; name: string } | null;

export const PLANT_MESSAGES = {
  unknownSpecies: "Unknown species",
  unknownParent: "Unknown parent plant",
  unknownBatch: "Unknown seed batch",
  ended: "This plant has ended",
  beforePlacement: "That's before the plant got to where it is now",
  beforeStage: "That's before the current stage started",
  notAStage: (stage: string, common: string) => `${stage} isn't a stage of ${common}`,
} as const;

const invalid = (message: string) => new HttpError(400, "invalid_input", message);

/** `YYYY-MM-DD` of now in `timeZone`. */
export const todayIn = (timeZone: string, now = new Date()) =>
  new Intl.DateTimeFormat("en-CA", { timeZone }).format(now);
const midnightUtc = (date: string) => new Date(`${date}T00:00:00Z`);

export async function loadSpecies(tx: Executor, id: string): Promise<Species> {
  const [row] = await tx.select({ data: species.data }).from(species).where(eq(species.id, id));
  if (!row) throw invalid(PLANT_MESSAGES.unknownSpecies);
  return row.data as Species;
}

async function lockPlant(tx: Tx, id: string): Promise<PlantRow> {
  const [row] = await tx.select().from(plant).where(eq(plant.id, id)).for("update");
  if (!row) throw new NotFoundError("No such plant");
  return row;
}

const assertAlive = (row: PlantRow) => {
  if (row.status !== "alive") throw new ConflictError(PLANT_MESSAGES.ended);
};

async function currentStage(tx: Executor, plantId: string): Promise<SpeciesStage> {
  const [row] = await tx
    .select({ stage: plantStage.stage })
    .from(plantStage)
    .where(eq(plantStage.plantId, plantId))
    .orderBy(desc(plantStage.time))
    .limit(1);
  return row!.stage as SpeciesStage;
}

// ------------------------------------------------------------------------------------ views

/** Views for plant rows in a fixed number of queries. */
export async function toPlantViews(tx: Executor, rows: PlantRow[]): Promise<PlantView[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);
  const speciesIds = [...new Set(rows.map((r) => r.speciesId))];

  const speciesRows = await tx
    .select({ id: species.id, data: species.data })
    .from(species)
    .where(inArray(species.id, speciesIds));
  const speciesById = new Map(speciesRows.map((s) => [s.id, s.data as Species]));

  const stages = await tx
    .selectDistinctOn([plantStage.plantId], {
      plantId: plantStage.plantId,
      stage: plantStage.stage,
      time: plantStage.time,
    })
    .from(plantStage)
    .where(inArray(plantStage.plantId, ids))
    .orderBy(plantStage.plantId, desc(plantStage.time));
  const stageById = new Map(stages.map((s) => [s.plantId, s]));

  const places = await tx
    .select({
      plantId: placement.plantId,
      since: placement.validFrom,
      siteId: site.id,
      siteKey: site.siteKey,
      systemId: system.id,
      systemName: system.name,
      systemLocation: system.locationId,
      vesselId: vessel.id,
      vesselName: vessel.name,
      vesselLocation: vessel.locationId,
    })
    .from(placement)
    .leftJoin(site, eq(site.id, placement.siteId))
    .leftJoin(system, eq(system.id, site.systemId))
    .leftJoin(vessel, eq(vessel.id, placement.vesselId))
    .where(and(inArray(placement.plantId, ids), isNull(placement.validTo)));
  const placeById = new Map<string, PlantPlacement>();
  for (const p of places) {
    const since = p.since.toISOString();
    if (p.siteId) {
      placeById.set(p.plantId, {
        type: "site",
        site_id: p.siteId,
        site_key: p.siteKey!,
        system_id: p.systemId!,
        system_name: p.systemName!,
        location_id: p.systemLocation!,
        since,
      });
    } else {
      placeById.set(p.plantId, {
        type: "vessel",
        vessel_id: p.vesselId!,
        vessel_name: p.vesselName!,
        location_id: p.vesselLocation!,
        since,
      });
    }
  }

  const photos = await tx
    .selectDistinctOn([photo.ownerId], { ownerId: photo.ownerId, id: photo.id })
    .from(photo)
    .where(and(eq(photo.ownerType, "plant"), inArray(photo.ownerId, ids)))
    .orderBy(photo.ownerId, desc(photo.takenAt));
  const thumbById = new Map(photos.map((p) => [p.ownerId, `/api/photos/${p.id}/thumb`]));
  const issues = await tx
    .select({ plantId: healthIssue.plantId, n: count() })
    .from(healthIssue)
    .where(and(inArray(healthIssue.plantId, ids), isNull(healthIssue.resolvedAt)))
    .groupBy(healthIssue.plantId);
  const issuesById = new Map(issues.map((i) => [i.plantId, Number(i.n)]));

  return rows.map((r) => {
    const sp = speciesById.get(r.speciesId);
    const st = stageById.get(r.id)!;
    return {
      id: r.id,
      name: r.name,
      species: { id: r.speciesId, common: sp?.names.common ?? r.speciesId, latin: sp?.names.latin ?? null },
      cultivar: r.cultivar,
      origin: r.origin as PlantView["origin"],
      origin_batch_id: r.originBatchId,
      parent_plant_id: r.parentPlantId,
      acquired_at: r.acquiredAt,
      status: r.status as PlantView["status"],
      ended_at: r.endedAt?.toISOString() ?? null,
      end_reason: r.endReason,
      care_overrides: r.careOverrides as Record<string, Profile>,
      stage: { stage: st.stage as SpeciesStage, since: st.time.toISOString() },
      placement: placeById.get(r.id) ?? null,
      photo_thumb: thumbById.get(r.id) ?? null,
      open_issues: issuesById.get(r.id) ?? 0,
    };
  });
}

export async function getPlantView(tx: Executor, id: string): Promise<PlantView> {
  const [row] = await tx.select().from(plant).where(eq(plant.id, id));
  if (!row) throw new NotFoundError("No such plant");
  return (await toPlantViews(tx, [row]))[0]!;
}

/** SQL: the plant's open placement matches `cond` (on placement p, site s, system sy, vessel v). */
const openPlacementWhere = (cond: SQL) => sql`exists (
  select 1 from ${placement} p
  left join ${site} s on s.id = p.site_id
  left join ${system} sy on sy.id = s.system_id
  left join ${vessel} v on v.id = p.vessel_id
  where p.plant_id = ${plant.id} and p.valid_to is null and ${cond})`;

export async function listPlants(db: Db, q: PlantQuery): Promise<PlantView[]> {
  const filters: SQL[] = [];
  const status = q.status ?? "alive";
  if (status !== "all") filters.push(eq(plant.status, status));
  if (q.species_id) filters.push(eq(plant.speciesId, q.species_id));
  if (q.location_id) filters.push(openPlacementWhere(sql`coalesce(sy.location_id, v.location_id) = ${q.location_id}`));
  if (q.system_id) filters.push(openPlacementWhere(sql`s.system_id = ${q.system_id}`));
  if (q.vessel_id) filters.push(openPlacementWhere(sql`p.vessel_id = ${q.vessel_id}`));
  const rows = await db
    .select()
    .from(plant)
    .where(and(...filters))
    .orderBy(asc(plant.name), asc(plant.createdAt));
  return toPlantViews(db, rows);
}

// ------------------------------------------------------------------------------------ placement

async function openPlacement(tx: Executor, plantId: string) {
  const [row] = await tx
    .select()
    .from(placement)
    .where(and(eq(placement.plantId, plantId), isNull(placement.validTo)));
  return row ?? null;
}

/** Closes the open placement at `at`; returns the vessel it left if that vessel is now empty. */
async function closePlacement(tx: Tx, plantId: string, at: Date): Promise<EmptiedVessel> {
  const open = await openPlacement(tx, plantId);
  if (!open) return null;
  if (at < open.validFrom) throw invalid(PLANT_MESSAGES.beforePlacement);
  await tx.update(placement).set({ validTo: at }).where(eq(placement.id, open.id));
  if (!open.vesselId) return null;
  const [left] = await tx
    .select({ n: count() })
    .from(placement)
    .where(and(eq(placement.vesselId, open.vesselId), isNull(placement.validTo)));
  if (left!.n > 0) return null;
  const [v] = await tx.select({ id: vessel.id, name: vessel.name }).from(vessel).where(eq(vessel.id, open.vesselId));
  return v ?? null;
}

async function place(tx: Tx, plantId: string, target: PlacementTarget, at: Date) {
  await assertPlaceable(tx, target);
  await tx.insert(placement).values({
    plantId,
    siteId: target.type === "site" ? target.id : null,
    vesselId: target.type === "vessel" ? target.id : null,
    validFrom: at,
  });
}

// ------------------------------------------------------------------------------------ commands

export type CreateCtx = { today: string };

/** Where a plant lives, as the activity log shows it. */
const whereRef = (p: PlantPlacement | null) =>
  !p
    ? null
    : p.type === "site"
      ? { type: "system", id: p.system_id, label: p.system_name, site_key: p.site_key }
      : { type: "vessel", id: p.vessel_id, label: p.vessel_name };
const plantRef = (v: { id: string; name: string }) => ({ type: "plant", id: v.id, label: v.name });

/** Creates a plant with its first stage, placement and journal entry. Call inside a transaction. */
export async function createPlant(tx: Tx, input: PlantInput, ctx: CreateCtx): Promise<string> {
  const sp = await loadSpecies(tx, input.species_id);
  if (input.parent_plant_id) {
    const [p] = await tx.select({ id: plant.id }).from(plant).where(eq(plant.id, input.parent_plant_id));
    if (!p) throw invalid(PLANT_MESSAGES.unknownParent);
  }
  if (input.origin_batch_id) {
    const [b] = await tx.select({ id: seedBatch.id }).from(seedBatch).where(eq(seedBatch.id, input.origin_batch_id));
    if (!b) throw invalid(PLANT_MESSAGES.unknownBatch);
  }
  const acquiredAt = input.acquired_at ?? ctx.today;
  const start = midnightUtc(acquiredAt);
  const [row] = await tx
    .insert(plant)
    .values({
      name: input.name,
      speciesId: input.species_id,
      cultivar: input.cultivar || null,
      origin: input.origin,
      originBatchId: input.origin_batch_id ?? null,
      parentPlantId: input.parent_plant_id ?? null,
      acquiredAt,
    })
    .returning({ id: plant.id });
  const id = row!.id;
  await tx.insert(plantStage).values({ plantId: id, stage: startingStage(sp, input.origin, input.stage), time: start });
  if (input.target) await place(tx, id, input.target, start);
  if (input.notes?.trim()) await tx.insert(journalEntry).values({ plantId: id, time: start, text: input.notes.trim() });
  await record(tx, {
    action: "plant.create",
    target: { type: "plant", id, label: input.name },
    placeId: await placeOf(tx, { type: "plant", id }),
    data: {
      species_id: input.species_id,
      origin: input.origin,
      ...(input.origin_batch_id && { batch_id: input.origin_batch_id }),
    },
  });
  return id;
}

export async function createPlantView(db: Db, input: PlantInput, ctx: CreateCtx): Promise<PlantView> {
  return db.transaction(async (tx) => getPlantView(tx, await createPlant(tx, input, ctx)));
}

export async function patchPlant(db: Db, id: string, input: PlantPatch): Promise<PlantView> {
  return db.transaction(async (tx) => {
    const row = await lockPlant(tx, id);
    const speciesId = input.species_id ?? row.speciesId;
    const sp = await loadSpecies(tx, speciesId);
    if (input.species_id && input.species_id !== row.speciesId) {
      const stage = await currentStage(tx, id);
      if (!sp.stages.includes(stage)) throw invalid(PLANT_MESSAGES.notAStage(stage, sp.names.common));
    }
    if (input.care_overrides) {
      const allowed = new Set<string>([...sp.stages, "default"]);
      const bad = Object.keys(input.care_overrides).find((k) => !allowed.has(k));
      if (bad) throw invalid(PLANT_MESSAGES.notAStage(bad, sp.names.common));
    }
    await tx
      .update(plant)
      .set({
        name: input.name ?? row.name,
        cultivar: input.cultivar !== undefined ? input.cultivar || null : row.cultivar,
        speciesId,
        careOverrides: input.care_overrides ?? row.careOverrides,
      })
      .where(eq(plant.id, id));
    const fields = (p: { name: string; cultivar: string | null; speciesId: string; careOverrides: unknown }) => ({
      name: p.name,
      cultivar: p.cultivar,
      species_id: p.speciesId,
      care_overrides: p.careOverrides,
    });
    const after = {
      name: input.name ?? row.name,
      cultivar: input.cultivar !== undefined ? input.cultivar || null : row.cultivar,
      speciesId,
      careOverrides: input.care_overrides ?? row.careOverrides,
    };
    const diff = changes(fields(row), fields(after), ["name", "cultivar", "species_id", "care_overrides"]);
    const view = await getPlantView(tx, id);
    if (diff)
      await record(tx, {
        action: "plant.update",
        target: plantRef(view),
        placeId: view.placement?.location_id ?? null,
        data: { changes: diff },
      });
    return view;
  });
}

export async function movePlant(db: Db, id: string, target: PlacementTarget | null, at?: string) {
  return db.transaction(async (tx) => {
    const row = await lockPlant(tx, id);
    assertAlive(row);
    const when = at ? new Date(at) : new Date();
    const before = await getPlantView(tx, id);
    const emptied = await closePlacement(tx, id, when);
    if (target) await place(tx, id, target, when);
    const after = await getPlantView(tx, id);
    await record(tx, {
      action: "plant.move",
      target: plantRef(after),
      placeId: after.placement?.location_id ?? before.placement?.location_id ?? null,
      data: { from: whereRef(before.placement), to: whereRef(after.placement), at: when.toISOString() },
    });
    return { plant: after, emptied_vessel: emptied };
  });
}

export async function setStage(db: Db, id: string, stage: SpeciesStage, at?: string): Promise<PlantView> {
  return db.transaction(async (tx) => {
    const row = await lockPlant(tx, id);
    assertAlive(row);
    const sp = await loadSpecies(tx, row.speciesId);
    if (!sp.stages.includes(stage)) throw invalid(PLANT_MESSAGES.notAStage(stage, sp.names.common));
    const when = at ? new Date(at) : new Date();
    const [last] = await tx
      .select({ time: plantStage.time })
      .from(plantStage)
      .where(eq(plantStage.plantId, id))
      .orderBy(desc(plantStage.time))
      .limit(1);
    if (last && when < last.time) throw invalid(PLANT_MESSAGES.beforeStage);
    const was = await currentStage(tx, id);
    const [st] = await tx
      .insert(plantStage)
      .values({ plantId: id, stage, time: when })
      .returning({ id: plantStage.id });
    const view = await getPlantView(tx, id);
    await record(tx, {
      action: "plant.stage",
      target: plantRef(view),
      entry: { type: "stage", id: st!.id },
      placeId: view.placement?.location_id ?? null,
      data: { changes: { stage: [was, stage] }, at: when.toISOString() },
    });
    return view;
  });
}

export async function endPlant(db: Db, id: string, input: { status: EndStatus; at?: string; reason?: string }) {
  return db.transaction(async (tx) => {
    const row = await lockPlant(tx, id);
    assertAlive(row);
    const when = input.at ? new Date(input.at) : new Date();
    const before = await getPlantView(tx, id);
    const emptied = await closePlacement(tx, id, when);
    await tx
      .update(plant)
      .set({ status: input.status, endedAt: when, endReason: input.reason?.trim() || null })
      .where(and(eq(plant.id, id), ne(plant.status, input.status)));
    await record(tx, {
      action: "plant.end",
      target: plantRef(before),
      placeId: before.placement?.location_id ?? null,
      data: {
        changes: { status: [row.status, input.status] },
        reason: input.reason?.trim() || null,
        from: whereRef(before.placement),
        at: when.toISOString(),
      },
    });
    return { plant: await getPlantView(tx, id), emptied_vessel: emptied };
  });
}
