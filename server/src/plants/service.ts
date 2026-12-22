import {
  type CareModifierKind,
  type DryLevelView,
  type EndStatus,
  type MoveResult,
  type NewHome,
  type PlacementTarget,
  type PlantInput,
  type PlantParent,
  type PlantPatch,
  type PlantPlacement,
  type PlantQuery,
  type PlantRecovery,
  type PlantStatus,
  type PlantTracking,
  type PlantView,
  type Profile,
  type SoilMoistureView,
  type Species,
  type SpeciesStage,
  startingStage,
} from "@rhizel/shared";
import { and, asc, count, desc, eq, inArray, isNull, max, ne, type SQL, sql } from "drizzle-orm";
import { inGroupWhen } from "../activity/context.js";
import { changes, placeOf, record, stamp } from "../activity/record.js";
import { aliasPatch, assertAliases } from "../aliases.js";
import { ensureTemplateRules } from "../care/rules.js";
import { clockMs, clockNow } from "../clock.js";
import type { Db, Executor, Tx } from "../db/client.js";
import {
  healthIssue,
  journalEntry,
  location,
  maintenance,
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
import { ConflictError, invalid, NotFoundError } from "../errors.js";
import { pruneServesOf } from "../gear/equipment.js";
import { gearOf } from "../gear/reach.js";
import { areaNames } from "../places/areas.js";
import { assertPlaceable } from "../places/occupancy.js";
import { findOrCreateRoom } from "../places/rooms.js";
import { insertSystem } from "../places/service.js";
import { markGot } from "../wishes/got.js";
import { dryLevelView, drySuggestion, soilMoistureView } from "./dryLevel.js";
import { resolveEndedIssues } from "./logs.js";
import { isActive, mediumOf, type RecoveryEffect, recoveriesOf, recoveryView, startRecovery } from "./recovery.js";

type PlantRow = typeof plant.$inferSelect;
type EmptiedVessel = { id: string; name: string } | null;

export const PLANT_MESSAGES = {
  unknownSpecies: "Unknown species",
  unknownParent: "Unknown parent plant",
  unknownBatch: "Unknown seed batch",
  unknownRoom: "No such room",
  ended: "This plant has ended",
  beforePlacement: "That's before the plant got to where it is now",
  beforeStage: "That's before the current stage started",
  notAStage: (stage: string, common: string) => `${stage} isn't a stage of ${common}`,
  ownAncestor: "A plant can't descend from itself",
  acquiredAfterHistory: "The plant's history starts before that date",
} as const;

const midnightUtc = (date: string) => new Date(`${date}T00:00:00Z`);

export async function loadSpecies(tx: Executor, id: string): Promise<Species> {
  const [row] = await tx.select({ data: species.data }).from(species).where(eq(species.id, id));
  if (!row) throw invalid(PLANT_MESSAGES.unknownSpecies);
  return row.data as Species;
}

export async function lockPlant(tx: Tx, id: string): Promise<PlantRow> {
  const [row] = await tx.select().from(plant).where(eq(plant.id, id)).for("update");
  if (!row) throw new NotFoundError("No such plant");
  return row;
}

export const assertAlive = (row: PlantRow) => {
  if (row.status !== "alive") throw new ConflictError(PLANT_MESSAGES.ended);
};

export async function currentStage(tx: Executor, plantId: string): Promise<SpeciesStage> {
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
export async function toPlantViews(
  tx: Executor,
  rows: PlantRow[],
  /** One plant's view: its dry level suggestion and soil moisture reading (lists skip both). */
  opts: { detail?: boolean } = {},
): Promise<PlantView[]> {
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
      systemArea: system.areaId,
      vesselId: vessel.id,
      vesselName: vessel.name,
      vesselLocation: vessel.locationId,
      vesselArea: vessel.areaId,
    })
    .from(placement)
    .leftJoin(site, eq(site.id, placement.siteId))
    .leftJoin(system, eq(system.id, site.systemId))
    .leftJoin(vessel, eq(vessel.id, placement.vesselId))
    .where(and(inArray(placement.plantId, ids), isNull(placement.validTo)));
  const placeAreas = await areaNames(
    tx,
    places.map((p) => p.systemArea ?? p.vesselArea),
  );
  const areaOf = (id: string | null) => ({ area_id: id, area_name: id ? (placeAreas.get(id) ?? null) : null });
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
        ...areaOf(p.systemArea),
        since,
      });
    } else {
      placeById.set(p.plantId, {
        type: "vessel",
        vessel_id: p.vesselId!,
        vessel_name: p.vesselName!,
        location_id: p.vesselLocation!,
        ...areaOf(p.vesselArea),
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
  const parentIds = [...new Set(rows.map((r) => r.parentPlantId).filter((x): x is string => x !== null))];
  const parents = parentIds.length ? await tx.select().from(plant).where(inArray(plant.id, parentIds)) : [];
  const parentById = new Map(parents.map((p) => [p.id, p]));
  const kids = await tx
    .select({ id: plant.parentPlantId, n: count() })
    .from(plant)
    .where(inArray(plant.parentPlantId, ids))
    .groupBy(plant.parentPlantId);
  const kidsById = new Map(kids.map((k) => [k.id!, Number(k.n)]));
  const now = clockNow();
  const recs = await recoveriesOf(tx, ids);
  const recoveryById = new Map<string, PlantRecovery>();
  for (const r of recs)
    if (!recoveryById.has(r.plantId) && isActive(r, now)) recoveryById.set(r.plantId, recoveryView(r, now));
  // The last repot on the plant or on where it lives now.
  const homes = [...placeById.values()].map((p) => (p.type === "site" ? p.system_id : p.vessel_id));
  const repots = await tx
    .select({ scopeId: maintenance.scopeId, time: max(maintenance.time) })
    .from(maintenance)
    .where(and(eq(maintenance.kind, "repot"), inArray(maintenance.scopeId, [...ids, ...homes])))
    .groupBy(maintenance.scopeId);
  const repotAt = new Map(repots.map((r) => [r.scopeId, r.time]));

  const dry = new Map<string, DryLevelView | null>();
  const soil = new Map<string, SoilMoistureView | null>();
  for (const r of rows)
    if (r.status === "alive" && placeById.get(r.id)?.type === "site") {
      dry.set(r.id, await dryLevelView(tx, r.id, opts.detail));
      if (opts.detail) soil.set(r.id, await soilMoistureView(tx, r.id, now));
    }

  const gear = await gearOf(
    tx,
    rows.map((r) => ({ type: "plant" as const, id: r.id })),
  );

  return rows.map((r) => {
    const sp = speciesById.get(r.speciesId);
    const st = stageById.get(r.id)!;
    const place = placeById.get(r.id);
    return {
      id: r.id,
      name: r.name,
      aliases: r.aliases,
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
      parent: parentOf(r.parentPlantId ? parentById.get(r.parentPlantId) : undefined),
      children: kidsById.get(r.id) ?? 0,
      tracking: r.tracking as PlantTracking,
      recovery: r.status === "alive" ? (recoveryById.get(r.id) ?? null) : null,
      modifiers: modifiersOf(r, st.stage, recoveryById.has(r.id)),
      last_repot: latestOf(
        repotAt.get(r.id),
        place ? repotAt.get(place.type === "site" ? place.system_id : place.vessel_id) : undefined,
      ),
      dry_level: dry.get(r.id) ?? null,
      soil_moisture: soil.get(r.id) ?? null,
      gear: gear.get(`plant:${r.id}`)?.gear ?? [],
    };
  });
}

/** Settling in, resting (stage dormant) and display, for a living plant. */
function modifiersOf(r: PlantRow, stage: string, settling: boolean): CareModifierKind[] {
  if (r.status !== "alive") return [];
  if (r.tracking === "display") return ["display"];
  const out: CareModifierKind[] = [];
  if (settling) out.push("settling");
  if (stage === "dormant") out.push("resting");
  return out;
}

function latestOf(...times: (Date | null | undefined)[]): string | null {
  const t = times.filter((x): x is Date => !!x).sort((a, b) => b.getTime() - a.getTime())[0];
  return t ? t.toISOString() : null;
}

function parentOf(p: PlantRow | undefined): PlantParent | null {
  if (!p) return null;
  return {
    id: p.id,
    name: p.name,
    status: p.status as PlantStatus,
    acquired_at: p.acquiredAt,
    ended_at: p.endedAt?.toISOString() ?? null,
  };
}

export async function getPlantView(tx: Executor, id: string): Promise<PlantView> {
  const [row] = await tx.select().from(plant).where(eq(plant.id, id));
  if (!row) throw new NotFoundError("No such plant");
  return (await toPlantViews(tx, [row], { detail: true }))[0]!;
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

export async function openPlacement(tx: Executor, plantId: string) {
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

/** Places the plant; returns the new placement's id. */
async function place(tx: Tx, plantId: string, target: PlacementTarget, at: Date): Promise<string> {
  await assertPlaceable(tx, target);
  const [row] = await tx
    .insert(placement)
    .values({
      plantId,
      siteId: target.type === "site" ? target.id : null,
      vesselId: target.type === "vessel" ? target.id : null,
      validFrom: at,
    })
    .returning({ id: placement.id });
  return row!.id;
}

// ------------------------------------------------------------------------------------ commands

/** `placedAt`: when the plant went into its target, if not on the day it was acquired (a graduating seedling moves today). */
export type CreateCtx = { today: string; placedAt?: Date };

const homeOf = (p: PlantPlacement | null) =>
  !p ? null : p.type === "site" ? { system_id: p.system_id } : { vessel_id: p.vessel_id };

/** Where a plant lives, as the activity log shows it. */
export const whereRef = (p: PlantPlacement | null) =>
  !p
    ? null
    : p.type === "site"
      ? { type: "system", id: p.system_id, label: p.system_name, site_key: p.site_key }
      : { type: "vessel", id: p.vessel_id, label: p.vessel_name };
export const plantRef = (v: { id: string; name: string }) => ({ type: "plant", id: v.id, label: v.name });

/** The pot's or jar's name: "<plant> pot", the plant's part cut so the whole fits the 80-character limit. */
function homeName(plantName: string, kind: NewHome["kind"]): string {
  const suffix = kind === "soil_pot" ? " pot" : " jar";
  return `${plantName.slice(0, 80 - suffix.length).trimEnd()}${suffix}`;
}

/** Kept with a `plant.create` entry (`data.undo`): the rows adding the plant made, so an undo removes only those. */
export type AddUndo = {
  stage: string;
  placement: string | null;
  note: string | null;
  recovery: RecoveryEffect | null;
  /** The pot or jar made for it, and that one's room when it was new too. */
  system: string | null;
  room: string | null;
  wish: string | null;
};
/** Kept with a `plant.move` entry (`data.undo`): the placements it closed and opened and what came of it. */
export type MoveUndo = {
  from: string | null;
  to: string | null;
  /** Equipment that stopped serving the plant because it left the room. */
  dropped: string[];
  recovery: RecoveryEffect | null;
};

/** Makes the plant's own pot or jar (and its room, when named and new); returns the one site the plant goes on. */
async function makeNewHome(
  tx: Tx,
  home: NewHome,
  plantName: string,
): Promise<{ site: string; system: string; room: string | null }> {
  let locationId: string;
  let madeRoom: string | null = null;
  if (home.location_id) {
    const [room] = await tx.select({ id: location.id }).from(location).where(eq(location.id, home.location_id));
    if (!room) throw invalid(PLANT_MESSAGES.unknownRoom);
    locationId = room.id;
  } else {
    const room = await findOrCreateRoom(tx, home.room_name!);
    locationId = room.id;
    if (room.made) madeRoom = room.id;
  }
  // Rules come after the plant is in, so a soil pot's watering interval follows its species.
  const systemId = await insertSystem(
    tx,
    { location_id: locationId, type: home.kind, name: homeName(plantName, home.kind), layout: { type: "single" } },
    { rules: false },
  );
  const [s] = await tx.select({ id: site.id }).from(site).where(eq(site.systemId, systemId)).limit(1);
  return { site: s!.id, system: systemId, room: madeRoom };
}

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
  const home = input.new_home ? await makeNewHome(tx, input.new_home, input.name) : null;
  const [row] = await tx
    .insert(plant)
    .values({
      name: input.name,
      aliases: assertAliases(input.name, input.aliases),
      speciesId: input.species_id,
      cultivar: input.cultivar || null,
      origin: input.origin,
      originBatchId: input.origin_batch_id ?? null,
      parentPlantId: input.parent_plant_id ?? null,
      acquiredAt,
      tracking: input.tracking ?? "full",
    })
    .returning({ id: plant.id });
  const id = row!.id;
  const [firstStage] = await tx
    .insert(plantStage)
    .values({ plantId: id, stage: startingStage(sp, input.origin, input.stage), time: start })
    .returning({ id: plantStage.id });
  let placed: string | null = null;
  if (input.target) placed = await place(tx, id, input.target, ctx.placedAt ?? start);
  if (home) {
    placed = await place(tx, id, { type: "site", id: home.site }, ctx.placedAt ?? start);
    await ensureTemplateRules(tx, { type: "system", id: home.system });
  }
  let note: string | null = null;
  if (input.notes?.trim()) {
    const [row] = await tx
      .insert(journalEntry)
      .values({ plantId: id, time: start, text: input.notes.trim() })
      .returning({ id: journalEntry.id });
    note = row!.id;
  }
  // The entry comes before what follows from it, but is written last: it keeps what the add made.
  const time = await stamp(tx);
  const placeId = await placeOf(tx, { type: "plant", id });
  const display = (input.tracking ?? "full") === "display";
  const recovery =
    (input.settling_in ?? (input.origin === "division" && !display))
      ? await startRecovery(tx, id, {
          at: start,
          reason: input.origin === "division" || input.origin === "cutting" ? input.origin : "manual",
        })
      : null;
  if (input.wish_id) await markGot(tx, input.wish_id, { plantId: id, speciesId: input.species_id });
  await record(tx, {
    action: "plant.create",
    target: { type: "plant", id, label: input.name },
    placeId,
    time,
    data: {
      species_id: input.species_id,
      origin: input.origin,
      ...(input.origin_batch_id && { batch_id: input.origin_batch_id }),
      undo: {
        stage: firstStage!.id,
        placement: placed,
        note,
        recovery,
        system: home?.system ?? null,
        room: home?.room ?? null,
        wish: input.wish_id ?? null,
      } satisfies AddUndo,
    },
  });
  return id;
}

/** With `wish_id`, the wish is marked got in the same transaction and activity group. */
export async function createPlantView(db: Db, input: PlantInput, ctx: CreateCtx): Promise<PlantView> {
  return inGroupWhen(!!input.wish_id || !!input.new_home, () =>
    db.transaction(async (tx) => getPlantView(tx, await createPlant(tx, input, ctx))),
  );
}

/** Refuses a parent that is the plant itself or descends from it. */
async function assertParent(tx: Executor, id: string, parentId: string) {
  let at: string | null = parentId;
  for (let hops = 0; at && hops < 1000; hops++) {
    if (at === id) throw invalid(PLANT_MESSAGES.ownAncestor);
    const [row] = await tx.select({ parent: plant.parentPlantId }).from(plant).where(eq(plant.id, at));
    if (!row) throw invalid(PLANT_MESSAGES.unknownParent);
    at = row.parent;
  }
}

/**
 * A new acquired date. The first stage and the first placement started at acquisition (midnight UTC of that date),
 * so they move with it; anything recorded later must stay after the new date.
 */
async function moveAcquired(tx: Tx, row: PlantRow, date: string) {
  const oldStart = midnightUtc(row.acquiredAt).getTime();
  const start = midnightUtc(date);
  const stages = await tx.select().from(plantStage).where(eq(plantStage.plantId, row.id)).orderBy(asc(plantStage.time));
  const places = await tx
    .select()
    .from(placement)
    .where(eq(placement.plantId, row.id))
    .orderBy(asc(placement.validFrom));
  const first = <T extends { time: Date }>(list: T[]) =>
    list[0] && list[0].time.getTime() === oldStart ? list[0] : undefined;
  const firstStage = first(stages);
  const firstPlace = first(places.map((p) => ({ ...p, time: p.validFrom })));
  const later = [
    ...stages.filter((x) => x !== firstStage).map((x) => x.time),
    ...places.filter((x) => x.id !== firstPlace?.id).map((x) => x.validFrom),
    ...(firstPlace?.validTo ? [firstPlace.validTo] : []),
  ];
  if (later.some((t) => t < start)) throw invalid(PLANT_MESSAGES.acquiredAfterHistory);
  if (firstStage) await tx.update(plantStage).set({ time: start }).where(eq(plantStage.id, firstStage.id));
  // The note entered with the plant sits at acquisition too.
  await tx
    .update(journalEntry)
    .set({ time: start })
    .where(and(eq(journalEntry.plantId, row.id), eq(journalEntry.time, new Date(oldStart))));
  if (firstPlace) await tx.update(placement).set({ validFrom: start }).where(eq(placement.id, firstPlace.id));
}

export async function patchPlant(db: Db, id: string, input: PlantPatch): Promise<PlantView> {
  return db.transaction((tx) => patchPlantIn(tx, id, input));
}

/** `quiet`: the caller logs the change in its own words (accepting a dry level), so it is not logged twice. */
async function patchPlantIn(tx: Tx, id: string, input: PlantPatch, quiet = false): Promise<PlantView> {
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
  if (input.parent_plant_id) await assertParent(tx, id, input.parent_plant_id);
  if (input.acquired_at && input.acquired_at !== row.acquiredAt) await moveAcquired(tx, row, input.acquired_at);
  const after = {
    name: input.name ?? row.name,
    aliases: aliasPatch(row.aliases, input.aliases, input.name ?? row.name),
    cultivar: input.cultivar !== undefined ? input.cultivar || null : row.cultivar,
    speciesId,
    careOverrides: input.care_overrides ?? row.careOverrides,
    acquiredAt: input.acquired_at ?? row.acquiredAt,
    parentPlantId: input.parent_plant_id !== undefined ? input.parent_plant_id : row.parentPlantId,
    tracking: input.tracking ?? row.tracking,
  };
  await tx.update(plant).set(after).where(eq(plant.id, id));
  const fields = (p: typeof after) => ({
    name: p.name,
    aliases: p.aliases,
    cultivar: p.cultivar,
    species_id: p.speciesId,
    care_overrides: p.careOverrides,
    acquired_at: p.acquiredAt,
    parent_plant_id: p.parentPlantId,
    tracking: p.tracking,
  });
  const diff = changes(fields(row), fields(after), [
    "name",
    "aliases",
    "cultivar",
    "species_id",
    "care_overrides",
    "acquired_at",
    "parent_plant_id",
    "tracking",
  ]);
  const view = await getPlantView(tx, id);
  if (diff && !quiet)
    await record(tx, {
      action: "plant.update",
      target: plantRef(view),
      placeId: view.placement?.location_id ?? null,
      data: { changes: diff },
    });
  return view;
}

export async function movePlant(db: Db, id: string, target: PlacementTarget | null, at?: string): Promise<MoveResult> {
  return db.transaction(async (tx) => {
    const row = await lockPlant(tx, id);
    assertAlive(row);
    const when = at ? new Date(at) : clockNow();
    const before = await getPlantView(tx, id);
    const left = await openPlacement(tx, id);
    const emptied = await closePlacement(tx, id, when);
    const placed = target ? await place(tx, id, target, when) : null;
    const after = await getPlantView(tx, id);
    // Placed in another room: equipment in any other room stops picking it. Unplacing keeps its picks (stale, like an
    // ended plant's, until the grower unticks them).
    const newRoom = after.placement?.location_id;
    const dropped =
      newRoom && before.placement?.location_id !== newRoom ? await pruneServesOf(tx, "plant", [id], newRoom) : [];
    // The move comes before the settling in it starts, but is written last: it keeps what it did.
    const time = await stamp(tx);
    // A new medium (soil → LECA, water → soil, …) means settling in.
    const from = await mediumOf(tx, homeOf(before.placement));
    const to = await mediumOf(tx, homeOf(after.placement));
    const settles = !!from && !!to && from !== to && row.tracking !== "display";
    const recovery = settles ? await startRecovery(tx, id, { at: when, reason: "medium_change" }) : null;
    await record(tx, {
      action: "plant.move",
      target: plantRef(after),
      placeId: after.placement?.location_id ?? before.placement?.location_id ?? null,
      time,
      data: {
        from: whereRef(before.placement),
        to: whereRef(after.placement),
        at: when.toISOString(),
        undo: { from: left?.id ?? null, to: placed, dropped, recovery } satisfies MoveUndo,
      },
    });
    return { plant: settles ? await getPlantView(tx, id) : after, emptied_vessel: emptied };
  });
}

export async function setStage(db: Db, id: string, stage: SpeciesStage, at?: string): Promise<PlantView> {
  return db.transaction(async (tx) => {
    const row = await lockPlant(tx, id);
    assertAlive(row);
    const sp = await loadSpecies(tx, row.speciesId);
    if (!sp.stages.includes(stage)) throw invalid(PLANT_MESSAGES.notAStage(stage, sp.names.common));
    const [last] = await tx
      .select({ time: plantStage.time })
      .from(plantStage)
      .where(eq(plantStage.plantId, id))
      .orderBy(desc(plantStage.time))
      .limit(1);
    // "Now" never lands before the current stage: a plant added just after local midnight east of UTC starts at a
    // midnight UTC that hasn't happened yet.
    const when = at ? new Date(at) : new Date(Math.max(clockMs(), last?.time.getTime() ?? 0));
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

export async function endPlant(
  db: Db,
  id: string,
  input: { status: EndStatus; at?: string; reason?: string },
): Promise<MoveResult> {
  return db.transaction(async (tx) => {
    const row = await lockPlant(tx, id);
    assertAlive(row);
    const when = input.at ? new Date(input.at) : clockNow();
    const before = await getPlantView(tx, id);
    const emptied = await closePlacement(tx, id, when);
    await tx
      .update(plant)
      .set({ status: input.status, endedAt: when, endReason: input.reason?.trim() || null })
      .where(and(eq(plant.id, id), ne(plant.status, input.status)));
    // Kept with the entry, so an undo reopens exactly these (bringBack.ts).
    const openIssueIds = await tx
      .select({ id: healthIssue.id })
      .from(healthIssue)
      .where(and(eq(healthIssue.plantId, id), isNull(healthIssue.resolvedAt)));
    await record(tx, {
      action: "plant.end",
      target: plantRef(before),
      placeId: before.placement?.location_id ?? null,
      data: {
        changes: { status: [row.status, input.status] },
        reason: input.reason?.trim() || null,
        from: whereRef(before.placement),
        at: when.toISOString(),
        resolved_issues: openIssueIds.map((i) => i.id),
      },
    });
    await resolveEndedIssues(tx, id, when, {
      target: plantRef(before),
      placeId: before.placement?.location_id ?? null,
    });
    return { plant: await getPlantView(tx, id), emptied_vessel: emptied };
  });
}

/**
 * Accepting writes the stage's `dry_pct` through the plant update; either answer starts the count again. One
 * transaction, logged as `plant.dry_level` with the answer and the suggested level.
 */
export async function answerDrySuggestion(db: Db, plantId: string, answer: "accept" | "dismiss"): Promise<PlantView> {
  return db.transaction(async (tx) => {
    await lockPlant(tx, plantId);
    const now = clockNow();
    const s = await drySuggestion(tx, plantId, now);
    if (!s) throw new NotFoundError("There is no dry level suggestion for this plant");
    if (answer === "accept") {
      const view = await getPlantView(tx, plantId);
      const stage = view.stage.stage;
      await patchPlantIn(
        tx,
        plantId,
        { care_overrides: { ...view.care_overrides, [stage]: { ...view.care_overrides[stage], dry_pct: s.pct } } },
        true,
      );
    }
    await tx.update(plant).set({ drySuggestAfter: now }).where(eq(plant.id, plantId));
    const view = await getPlantView(tx, plantId);
    await record(tx, {
      action: "plant.dry_level",
      target: plantRef(view),
      placeId: view.placement?.location_id ?? null,
      data: { answer, pct: s.pct },
    });
    return view;
  });
}
