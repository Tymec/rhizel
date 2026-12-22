import type { VesselInput, VesselPatch, VesselView } from "@rhizel/shared";
import { and, asc, count, eq, inArray, isNull, ne, type SQL } from "drizzle-orm";
import { changes, record } from "../activity/record.js";
import { aliasPatch, assertAliases } from "../aliases.js";
import { ensureTemplateRules } from "../care/rules.js";
import type { Db, Executor } from "../db/client.js";
import { location, placement, plant, seedBatch, vessel } from "../db/schema.js";
import { ConflictError, HttpError, NotFoundError } from "../errors.js";
import { pruneServesOf } from "../gear/equipment.js";
import { gearOf, reachChanged } from "../gear/reach.js";
import { areaNames, areaWords, assertAreaIn, lockTargetArea } from "../places/areas.js";

type VesselRow = typeof vessel.$inferSelect;

async function assertRoom(tx: Executor, id: string) {
  const [row] = await tx.select({ id: location.id }).from(location).where(eq(location.id, id));
  if (!row) throw new HttpError(400, "invalid_input", "Unknown room");
}

/** Open placements of display plants per vessel. */
async function vesselDisplayCounts(tx: Executor, ids: string[]): Promise<Map<string, number>> {
  if (ids.length === 0) return new Map();
  const rows = await tx
    .select({ id: placement.vesselId, n: count() })
    .from(placement)
    .innerJoin(plant, eq(plant.id, placement.plantId))
    .where(and(inArray(placement.vesselId, ids), isNull(placement.validTo), eq(plant.tracking, "display")))
    .groupBy(placement.vesselId);
  return new Map(rows.map((r) => [r.id!, r.n]));
}

/** Open placements per vessel. */
async function vesselPlantCounts(tx: Executor, ids: string[]): Promise<Map<string, number>> {
  if (ids.length === 0) return new Map();
  const rows = await tx
    .select({ id: placement.vesselId, n: count() })
    .from(placement)
    .where(and(inArray(placement.vesselId, ids), isNull(placement.validTo)))
    .groupBy(placement.vesselId);
  return new Map(rows.map((r) => [r.id!, r.n]));
}

/** Views for vessel rows in a fixed number of queries. */
async function toVesselViews(tx: Executor, rows: VesselRow[]): Promise<VesselView[]> {
  const ids = rows.map((r) => r.id);
  const plants = await vesselPlantCounts(tx, ids);
  const display = await vesselDisplayCounts(tx, ids);
  const names = await areaNames(
    tx,
    rows.map((r) => r.areaId),
  );
  const batches = new Map<string, number>();
  if (ids.length > 0) {
    const b = await tx
      .select({ id: seedBatch.vesselId, n: count() })
      .from(seedBatch)
      .where(and(inArray(seedBatch.vesselId, ids), eq(seedBatch.status, "active")))
      .groupBy(seedBatch.vesselId);
    for (const r of b) batches.set(r.id, r.n);
  }
  const gear = await gearOf(
    tx,
    rows.map((r) => ({ type: "vessel" as const, id: r.id })),
  );
  return rows.map((r) => ({
    id: r.id,
    heated: gear.get(`vessel:${r.id}`)?.heated ?? null,
    gear: gear.get(`vessel:${r.id}`)?.gear ?? [],
    location_id: r.locationId,
    area_id: r.areaId,
    area_name: r.areaId ? (names.get(r.areaId) ?? null) : null,
    name: r.name,
    aliases: r.aliases,
    kind: r.kind as VesselView["kind"],
    medium: r.medium as VesselView["medium"],
    status: r.status as VesselView["status"],
    plant_count: plants.get(r.id) ?? 0,
    display_count: display.get(r.id) ?? 0,
    active_batches: batches.get(r.id) ?? 0,
  }));
}

export async function getVesselView(tx: Executor, id: string): Promise<VesselView> {
  const [row] = await tx.select().from(vessel).where(eq(vessel.id, id));
  if (!row) throw new NotFoundError("No such vessel");
  return (await toVesselViews(tx, [row]))[0]!;
}

export async function listVessels(
  db: Db,
  q: { location_id?: string; include_archived?: "true" | "false" },
): Promise<VesselView[]> {
  const filters: SQL[] = [];
  if (q.location_id) filters.push(eq(vessel.locationId, q.location_id));
  if (q.include_archived !== "true") filters.push(ne(vessel.status, "archived"));
  const rows = await db
    .select()
    .from(vessel)
    .where(and(...filters))
    .orderBy(asc(vessel.name), asc(vessel.createdAt));
  return toVesselViews(db, rows);
}

export async function createVessel(db: Db, input: VesselInput): Promise<VesselView> {
  return db.transaction(async (tx) => {
    const inArea = input.area_id ? await lockTargetArea(tx, input.area_id) : null;
    await assertRoom(tx, input.location_id);
    assertAreaIn(inArea, input.location_id);
    const [row] = await tx
      .insert(vessel)
      .values({
        locationId: input.location_id,
        name: input.name,
        aliases: assertAliases(input.name, input.aliases),
        kind: input.kind,
        medium: input.medium,
        areaId: inArea?.id ?? null,
      })
      .returning();
    await ensureTemplateRules(tx, { type: "vessel", id: row!.id });
    await record(tx, {
      action: "vessel.create",
      target: { type: "vessel", id: row!.id, label: row!.name },
      placeId: row!.locationId,
      data: { kind: row!.kind, medium: row!.medium, ...(row!.areaId && { area_id: row!.areaId }) },
    });
    if (row!.areaId) await reachChanged(tx, { vessels: [row!.id] });
    return (await toVesselViews(tx, [row!]))[0]!;
  });
}

export async function patchVessel(db: Db, id: string, input: VesselPatch): Promise<VesselView> {
  return db.transaction(async (tx) => {
    const inArea = input.area_id ? await lockTargetArea(tx, input.area_id) : null;
    const [old] = await tx.select().from(vessel).where(eq(vessel.id, id)).for("update");
    if (!old) throw new NotFoundError("No such vessel");
    if (input.location_id && input.location_id !== old.locationId) await assertRoom(tx, input.location_id);
    if (input.status === "archived" && old.status !== "archived") {
      const n = (await vesselPlantCounts(tx, [id])).get(id) ?? 0;
      if (n > 0) throw new ConflictError("Move the plants out first");
    }
    const after = {
      location_id: input.location_id ?? old.locationId,
      name: input.name ?? old.name,
      aliases: aliasPatch(old.aliases, input.aliases, input.name ?? old.name),
      kind: input.kind ?? old.kind,
      medium: input.medium ?? old.medium,
      status: input.status ?? old.status,
      // A new room clears the area unless one in that room is given.
      area_id:
        input.area_id !== undefined
          ? input.area_id
          : input.location_id && input.location_id !== old.locationId
            ? null
            : old.areaId,
    };
    assertAreaIn(inArea, after.location_id);
    await tx
      .update(vessel)
      // Room and area in one statement: the composite key would refuse them one at a time.
      .set({
        locationId: after.location_id,
        name: after.name,
        aliases: after.aliases,
        kind: after.kind,
        medium: after.medium,
        status: after.status,
        areaId: after.area_id,
      })
      .where(eq(vessel.id, id));
    if (after.location_id !== old.locationId) await pruneServesOf(tx, "vessel", [id], after.location_id);
    // Area changes and archiving or un-archiving change what lights on its area reach.
    if (after.area_id !== old.areaId || after.status !== old.status)
      await reachChanged(tx, { vessels: [id], areas: [old.areaId] });
    const view = await getVesselView(tx, id);
    const before = {
      location_id: old.locationId,
      name: old.name,
      aliases: old.aliases,
      kind: old.kind,
      medium: old.medium,
      status: old.status,
      area_id: old.areaId,
    };
    const diff = changes(before, after, ["location_id", "name", "aliases", "kind", "medium", "status", "area_id"]);
    if (diff)
      await record(tx, {
        action: "vessel.update",
        target: { type: "vessel", id, label: view.name },
        placeId: view.location_id,
        data: { changes: diff, ...(diff.area_id && { areas: await areaWords(tx, old.areaId, after.area_id) }) },
      });
    return view;
  });
}
