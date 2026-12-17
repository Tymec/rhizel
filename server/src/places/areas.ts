import {
  AREA_MESSAGES,
  type AreaInput,
  type AreaItemType,
  type AreaKind,
  type AreaMove,
  type AreaPatch,
  type AreaView,
} from "@rhizel/shared";
import { and, asc, count, eq, inArray, isNull, max, ne, sql } from "drizzle-orm";
import { changes, record } from "../activity/record.js";
import { aliasPatch, assertAliases } from "../aliases.js";
import type { Db, Executor } from "../db/client.js";
import { area, equipment, equipmentServes, location, placement, site, system, vessel } from "../db/schema.js";
import { countEnvReadingsMany, deleteEnvReadingsFor } from "../env/readings.js";
import { ConflictError, HttpError, isUniqueViolation, NotFoundError } from "../errors.js";
import { areaMembers, convertAreaPicks, reachChanged, syncPeriods } from "../gear/reach.js";

type AreaRow = typeof area.$inferSelect;

const areaRef = (a: { id: string; name: string }) => ({ type: "area", id: a.id, label: a.name });
const bad = (message: string) => new HttpError(400, "invalid_input", message);

/** Views with their counts: systems not retired, active vessels, plants placed in them now (one query per count). */
async function areaViews(db: Executor, rows: AreaRow[]): Promise<AreaView[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);
  const [systems, vessels, plantsInSystems, plantsInVessels] = await Promise.all([
    db
      .select({ id: system.areaId, n: count() })
      .from(system)
      .where(and(inArray(system.areaId, ids), ne(system.status, "retired")))
      .groupBy(system.areaId),
    db
      .select({ id: vessel.areaId, n: count() })
      .from(vessel)
      .where(and(inArray(vessel.areaId, ids), eq(vessel.status, "active")))
      .groupBy(vessel.areaId),
    db
      .select({ id: system.areaId, n: count() })
      .from(placement)
      .innerJoin(site, eq(site.id, placement.siteId))
      .innerJoin(system, eq(system.id, site.systemId))
      .where(and(isNull(placement.validTo), inArray(system.areaId, ids)))
      .groupBy(system.areaId),
    db
      .select({ id: vessel.areaId, n: count() })
      .from(placement)
      .innerJoin(vessel, eq(vessel.id, placement.vesselId))
      .where(and(isNull(placement.validTo), inArray(vessel.areaId, ids)))
      .groupBy(vessel.areaId),
  ]);
  const readingCounts = await countEnvReadingsMany(db, "area", ids);
  const tally = (list: { id: string | null; n: number }[]) => new Map(list.map((r) => [r.id, r.n]));
  const [s, v, ps, pv] = [tally(systems), tally(vessels), tally(plantsInSystems), tally(plantsInVessels)];
  return rows.map((r) => ({
    id: r.id,
    location_id: r.locationId,
    name: r.name,
    aliases: r.aliases,
    kind: r.kind as AreaKind,
    sort: r.sort,
    systems: s.get(r.id) ?? 0,
    vessels: v.get(r.id) ?? 0,
    plants: (ps.get(r.id) ?? 0) + (pv.get(r.id) ?? 0),
    reading_count: readingCounts.get(r.id) ?? 0,
  }));
}

/** Areas of one room (or every room), in their room's order: sort, then name. */
export async function listAreas(db: Executor, q: { location_id?: string } = {}): Promise<AreaView[]> {
  const rows = await db
    .select()
    .from(area)
    .where(q.location_id ? eq(area.locationId, q.location_id) : undefined)
    .orderBy(asc(area.locationId), asc(area.sort), asc(area.name));
  return areaViews(db, rows);
}

async function getArea(db: Executor, id: string): Promise<AreaView> {
  const [row] = await db.select().from(area).where(eq(area.id, id));
  if (!row) throw new NotFoundError(AREA_MESSAGES.unknownArea);
  return (await areaViews(db, [row]))[0]!;
}

/** Area names are unique in their room, ignoring case (names arrive trimmed). */
async function nameFree(tx: Executor, roomId: string, name: string, exceptId?: string) {
  const same = and(eq(area.locationId, roomId), sql`lower(${area.name}) = lower(${name})`);
  const [row] = await tx
    .select({ id: area.id })
    .from(area)
    .where(exceptId ? and(same, ne(area.id, exceptId)) : same);
  if (row) throw new ConflictError(AREA_MESSAGES.nameTaken(name));
}

/** Two requests racing past the name check end on the unique index: still the same 409. */
async function uniqueName<T>(name: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (err) {
    if (isUniqueViolation(err, "area_location_name_uq")) throw new ConflictError(AREA_MESSAGES.nameTaken(name));
    throw err;
  }
}

export async function createArea(db: Db, input: AreaInput): Promise<AreaView> {
  const kind = input.kind ?? "other";
  return uniqueName(input.name, () =>
    db.transaction(async (tx) => {
      // Shared lock: the room can't be deleted under the new area.
      const [room] = await tx
        .select({ id: location.id })
        .from(location)
        .where(eq(location.id, input.location_id))
        .for("share");
      if (!room) throw bad("Unknown room");
      await nameFree(tx, room.id, input.name);
      const [last] = await tx
        .select({ sort: max(area.sort) })
        .from(area)
        .where(eq(area.locationId, room.id));
      const [row] = await tx
        .insert(area)
        .values({
          locationId: room.id,
          name: input.name,
          aliases: assertAliases(input.name, input.aliases),
          kind,
          sort: (last?.sort ?? -1) + 1,
        })
        .returning();
      await record(tx, {
        action: "area.create",
        target: areaRef(row!),
        placeId: row!.locationId,
        data: { kind: row!.kind },
      });
      return (await areaViews(tx, [row!]))[0]!;
    }),
  );
}

async function lockArea(tx: Executor, id: string, mode: "update" | "share" = "update"): Promise<AreaRow> {
  const [row] = await tx.select().from(area).where(eq(area.id, id)).for(mode);
  if (!row) throw new NotFoundError(AREA_MESSAGES.unknownArea);
  return row;
}

export async function patchArea(db: Db, id: string, input: AreaPatch): Promise<AreaView> {
  return uniqueName(input.name ?? "", () =>
    db.transaction(async (tx) => {
      const old = await lockArea(tx, id);
      if (input.name !== undefined) await nameFree(tx, old.locationId, input.name, old.id);
      const [row] = await tx
        .update(area)
        .set({
          name: input.name ?? old.name,
          kind: input.kind ?? old.kind,
          aliases: aliasPatch(old.aliases, input.aliases, input.name ?? old.name),
        })
        .where(eq(area.id, old.id))
        .returning();
      const diff = changes(old, row!, ["name", "kind", "aliases"]);
      if (diff)
        await record(tx, {
          action: "area.update",
          target: areaRef(row!),
          placeId: row!.locationId,
          data: { changes: diff },
        });
      return (await areaViews(tx, [row!]))[0]!;
    }),
  );
}

/**
 * Deletes an area. Its systems and vessels (retired and archived ones too) stay in the room with no area. Lights set
 * on it keep lighting the same things (see convertAreaPicks).
 */
export async function deleteArea(
  db: Db,
  id: string,
): Promise<{ id: string; name: string; held: number; converted: string[] }> {
  return db.transaction(async (tx) => {
    const row = await lockArea(tx, id);
    // Lights on it keep lighting what it holds now: read the members, then turn the area pick into picks of them.
    const members = await areaMembers(tx, [row.id]);
    const converted = await convertAreaPicks(tx, await pickersOf(tx, row.id), members, [row.id]);
    const systems = await tx
      .update(system)
      .set({ areaId: null })
      .where(eq(system.areaId, row.id))
      .returning({ id: system.id });
    const vessels = await tx
      .update(vessel)
      .set({ areaId: null })
      .where(eq(vessel.areaId, row.id))
      .returning({ id: vessel.id });
    await deleteEnvReadingsFor(tx, "area", [row.id]);
    await tx.delete(area).where(eq(area.id, row.id));
    // Same reach as before, so normally no new period; synced in case a member went stale meanwhile.
    await syncPeriods(tx, converted);
    const held = systems.length + vessels.length;
    const names = converted.length
      ? (
          await tx
            .select({ name: equipment.name })
            .from(equipment)
            .where(inArray(equipment.id, converted))
            .orderBy(asc(equipment.name))
        ).map((e) => e.name)
      : [];
    await record(tx, {
      action: "area.delete",
      target: areaRef(row),
      placeId: row.locationId,
      data: { held, ...(names.length && { converted: names }) },
    });
    return { id: row.id, name: row.name, held, converted: names };
  });
}

/** A room going away takes its areas (they can only be empty then: the room has no systems or vessels left). */
export async function deleteRoomAreas(tx: Executor, roomId: string) {
  const gone = await tx.select({ id: area.id }).from(area).where(eq(area.locationId, roomId));
  await deleteEnvReadingsFor(
    tx,
    "area",
    gone.map((a) => a.id),
  );
  await tx.delete(area).where(eq(area.locationId, roomId));
}

/**
 * The area a system or vessel is being put in, share-locked so it can't be deleted under the write. Lock it before the
 * item (deleteArea locks the area, then its items). 400 when it doesn't exist or is in another room.
 */
export async function lockTargetArea(tx: Executor, areaId: string): Promise<{ id: string; locationId: string }> {
  const [row] = await tx
    .select({ id: area.id, locationId: area.locationId })
    .from(area)
    .where(eq(area.id, areaId))
    .for("share");
  if (!row) throw bad(AREA_MESSAGES.unknownArea);
  return row;
}

export function assertAreaIn(a: { locationId: string } | null, roomId: string) {
  if (a && a.locationId !== roomId) throw bad(AREA_MESSAGES.areaElsewhere);
}

/** Names of areas by id. */
export async function areaNames(tx: Executor, ids: (string | null)[]): Promise<Map<string, string>> {
  const wanted = [...new Set(ids.filter((i): i is string => !!i))];
  if (wanted.length === 0) return new Map();
  const rows = await tx.select({ id: area.id, name: area.name }).from(area).where(inArray(area.id, wanted));
  return new Map(rows.map((r) => [r.id, r.name]));
}

/** An area change in words for the activity sentence: the names, from and to (null: no area). */
export async function areaWords(tx: Executor, from: string | null, to: string | null) {
  const names = await areaNames(tx, [from, to]);
  return { from: from ? (names.get(from) ?? null) : null, to: to ? (names.get(to) ?? null) : null };
}

/**
 * Several systems and vessels to one area of their room, or out of any area (`area_id: null`), all or nothing. Moving
 * rooms stays per item. One activity entry for the lot.
 */
export async function moveToArea(db: Db, input: AreaMove): Promise<{ area: AreaView | null; count: number }> {
  return db.transaction(async (tx) => {
    // The area first, then the items in id order (deleteArea locks the area, then its items).
    const target = input.area_id ? await lockTargetArea(tx, input.area_id) : null;
    const ids = (type: AreaItemType) =>
      input.items
        .filter((i) => i.type === type)
        .map((i) => i.id)
        .sort();
    const [systemIds, vesselIds] = [ids("system"), ids("vessel")];
    const lock = async (type: AreaItemType, wanted: string[]) => {
      if (wanted.length === 0) return [];
      const t = type === "system" ? system : vessel;
      const rows = await tx
        .select({ id: t.id, name: t.name, room: t.locationId, areaId: t.areaId })
        .from(t)
        .where(inArray(t.id, wanted))
        .orderBy(t.id)
        .for("update");
      const found = new Set(rows.map((r) => r.id));
      const missing = wanted.find((id) => !found.has(id));
      if (missing) throw new NotFoundError(`No such ${type}`);
      return rows.map((r) => ({ ...r, type }));
    };
    const items = [...(await lock("system", systemIds)), ...(await lock("vessel", vesselIds))];
    if (target && items.some((i) => i.room !== target.locationId)) throw bad(AREA_MESSAGES.moveElsewhere);
    const areaId = target?.id ?? null;
    if (systemIds.length) await tx.update(system).set({ areaId }).where(inArray(system.id, systemIds));
    if (vesselIds.length) await tx.update(vessel).set({ areaId }).where(inArray(vessel.id, vesselIds));
    const fromAreas = [...new Set(items.map((i) => i.areaId).filter((a): a is string => !!a && a !== areaId))];
    await reachChanged(tx, { areas: [...fromAreas, areaId], systems: systemIds, vessels: vesselIds });

    const names = await areaNames(tx, [...fromAreas, areaId]);
    const rooms = [...new Set(items.map((i) => i.room))];
    const [room] =
      !target && rooms.length === 1
        ? await tx.select({ id: location.id, name: location.name }).from(location).where(eq(location.id, rooms[0]!))
        : [];
    await record(tx, {
      action: "area.move",
      target: target
        ? areaRef({ id: target.id, name: names.get(target.id) ?? "" })
        : room
          ? { type: "location", id: room.id, label: room.name }
          : undefined,
      placeId: target?.locationId ?? room?.id ?? null,
      data: {
        count: items.length,
        ...(!target && { out: true }),
        items: items.map((i) => ({ type: i.type, id: i.id, label: i.name })),
        from_areas: fromAreas.map((id) => ({ id, label: names.get(id) ?? "" })),
      },
    });
    return { area: target ? await getArea(tx, target.id) : null, count: items.length };
  });
}

/** Equipment (any status) whose scope picks this area. */
export async function pickersOf(tx: Executor, areaId: string): Promise<string[]> {
  const rows = await tx
    .select({ id: equipmentServes.equipmentId })
    .from(equipmentServes)
    .where(and(eq(equipmentServes.targetType, "area"), eq(equipmentServes.targetId, areaId)))
    .orderBy(equipmentServes.equipmentId);
  return rows.map((r) => r.id);
}
