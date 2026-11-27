import {
  EQUIPMENT_KINDS,
  EQUIPMENT_MESSAGES,
  type EquipmentInput,
  type EquipmentKind,
  type EquipmentPatch,
  type EquipmentPower,
  type EquipmentStatus,
  type EquipmentView,
  type ServeTarget,
} from "@rhizel/shared";
import { and, desc, eq, inArray, isNull, ne } from "drizzle-orm";
import { changes, record } from "../activity/record.js";
import { dropLinkedLine } from "../costs/purchases.js";
import type { Db, Executor } from "../db/client.js";
import {
  equipment,
  equipmentPeriod,
  equipmentServes,
  location,
  placement,
  plant,
  rack,
  site,
  system,
  vessel,
} from "../db/schema.js";
import { HttpError, NotFoundError } from "../errors.js";
import { removePhotoFiles } from "../photos/store.js";

type EquipmentRow = typeof equipment.$inferSelect;
type Serve = { type: ServeTarget; id: string };

const target = (row: { id: string; name: string }) => ({ target: { type: "equipment", id: row.id, label: row.name } });
const bad = (message: string) => new HttpError(400, "invalid_input", message);

/** Views for equipment rows in a fixed number of queries (racks, serve rows, then names per target type). */
async function equipmentViews(tx: Executor, rows: EquipmentRow[]): Promise<EquipmentView[]> {
  if (rows.length === 0) return [];
  const rackIds = [...new Set(rows.flatMap((r) => (r.rackId ? [r.rackId] : [])))];
  const racks = rackIds.length
    ? await tx.select({ id: rack.id, name: rack.name }).from(rack).where(inArray(rack.id, rackIds))
    : [];
  const rackName = new Map(racks.map((r) => [r.id, r.name]));
  const serves = await tx
    .select()
    .from(equipmentServes)
    .where(
      inArray(
        equipmentServes.equipmentId,
        rows.map((r) => r.id),
      ),
    );
  const names = new Map<string, string>();
  const tables = { system, vessel, plant } as const;
  await Promise.all(
    (Object.keys(tables) as ServeTarget[]).map(async (type) => {
      const ids = [...new Set(serves.filter((s) => s.targetType === type).map((s) => s.targetId))];
      if (ids.length === 0) return;
      const t = tables[type];
      for (const r of await tx.select({ id: t.id, name: t.name }).from(t).where(inArray(t.id, ids))) {
        names.set(`${type}:${r.id}`, r.name);
      }
    }),
  );
  return rows.map((r) => ({
    id: r.id,
    location_id: r.locationId,
    rack_id: r.rackId,
    rack_name: r.rackId ? (rackName.get(r.rackId) ?? null) : null,
    kind: r.kind as EquipmentKind,
    name: r.name,
    power: r.power as EquipmentPower,
    watts: r.watts,
    hours_per_day: r.hoursPerDay,
    in_use_since: r.inUseSince,
    notes: r.notes,
    status: r.status as EquipmentStatus,
    retired_at: r.retiredAt?.toISOString() ?? null,
    serves: serves
      .filter((s) => s.equipmentId === r.id)
      .map((s) => ({
        type: s.targetType as ServeTarget,
        id: s.targetId,
        name: names.get(`${s.targetType}:${s.targetId}`) ?? "",
      }))
      .sort((a, b) => a.name.localeCompare(b.name)),
  }));
}

const one = async (tx: Executor, row: EquipmentRow) => (await equipmentViews(tx, [row]))[0]!;

const kindRank = (k: string) => EQUIPMENT_KINDS.indexOf(k as EquipmentKind);

/** Active first, then kind order, then name A to Z. Retired ones only on request. */
export async function listEquipment(
  db: Db,
  q: { location_id?: string; target_type?: ServeTarget; target_id?: string; include_retired?: boolean },
): Promise<EquipmentView[]> {
  const where = [];
  if (q.location_id) where.push(eq(equipment.locationId, q.location_id));
  if (q.target_type && q.target_id) {
    const ids = db
      .select({ id: equipmentServes.equipmentId })
      .from(equipmentServes)
      .where(and(eq(equipmentServes.targetType, q.target_type), eq(equipmentServes.targetId, q.target_id)));
    where.push(inArray(equipment.id, ids));
  }
  const rows = await db
    .select()
    .from(equipment)
    .where(and(...where));
  const kept = q.include_retired ? rows : rows.filter((r) => r.status === "active");
  kept.sort(
    (a, b) =>
      Number(a.status !== "active") - Number(b.status !== "active") ||
      kindRank(a.kind) - kindRank(b.kind) ||
      a.name.localeCompare(b.name),
  );
  return equipmentViews(db, kept);
}

async function lockEquipment(tx: Executor, id: string): Promise<EquipmentRow> {
  const [row] = await tx.select().from(equipment).where(eq(equipment.id, id)).for("update");
  if (!row) throw new NotFoundError(EQUIPMENT_MESSAGES.noEquipment);
  return row;
}

async function assertRack(tx: Executor, rackId: string, roomId: string) {
  // Shared lock, so a concurrent rack delete can't turn this 400 into a foreign-key 500.
  const [row] = await tx.select({ locationId: rack.locationId }).from(rack).where(eq(rack.id, rackId)).for("share");
  if (!row) throw bad(EQUIPMENT_MESSAGES.noRack);
  if (row.locationId !== roomId) throw bad(EQUIPMENT_MESSAGES.rackElsewhere);
}

/** Every target must exist, be live and sit in the room (a plant's room is its open placement's). */
async function assertServes(tx: Executor, serves: Serve[], roomId: string) {
  const ids = (type: ServeTarget) => serves.filter((s) => s.type === type).map((s) => s.id);
  const systems = ids("system");
  const vessels = ids("vessel");
  const plants = ids("plant");
  const found = <T extends { id: string }>(rows: T[], wanted: string[]) => {
    const byId = new Map(rows.map((r) => [r.id, r]));
    return wanted.map((id) => {
      const r = byId.get(id);
      if (!r) throw bad(EQUIPMENT_MESSAGES.serveGone);
      return r;
    });
  };
  if (systems.length) {
    const rows = await tx
      .select({ id: system.id, room: system.locationId, status: system.status })
      .from(system)
      .where(inArray(system.id, systems));
    for (const r of found(rows, systems)) {
      if (r.status === "retired") throw bad(EQUIPMENT_MESSAGES.serveRetired);
      if (r.room !== roomId) throw bad(EQUIPMENT_MESSAGES.serveElsewhere);
    }
  }
  if (vessels.length) {
    const rows = await tx
      .select({ id: vessel.id, room: vessel.locationId, status: vessel.status })
      .from(vessel)
      .where(inArray(vessel.id, vessels));
    for (const r of found(rows, vessels)) {
      if (r.status !== "active") throw bad(EQUIPMENT_MESSAGES.serveArchived);
      if (r.room !== roomId) throw bad(EQUIPMENT_MESSAGES.serveElsewhere);
    }
  }
  if (plants.length) {
    const rows = await tx.select({ id: plant.id, status: plant.status }).from(plant).where(inArray(plant.id, plants));
    for (const r of found(rows, plants)) if (r.status !== "alive") throw bad(EQUIPMENT_MESSAGES.serveDead);
    const rooms = await roomsOf(
      tx,
      plants.map((id) => ({ type: "plant", id })),
    );
    for (const id of plants) {
      const room = rooms.get(`plant:${id}`);
      if (!room) throw bad(EQUIPMENT_MESSAGES.servePlantUnplaced);
      if (room !== roomId) throw bad(EQUIPMENT_MESSAGES.serveElsewhere);
    }
  }
}

/** The room each serve target is in now (a plant's is its open placement's); missing when it has none. */
async function roomsOf(tx: Executor, serves: Serve[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const ids = (type: ServeTarget) => serves.filter((s) => s.type === type).map((s) => s.id);
  const [systems, vessels, plants] = [ids("system"), ids("vessel"), ids("plant")];
  if (systems.length)
    for (const r of await tx
      .select({ id: system.id, room: system.locationId })
      .from(system)
      .where(inArray(system.id, systems)))
      out.set(`system:${r.id}`, r.room);
  if (vessels.length)
    for (const r of await tx
      .select({ id: vessel.id, room: vessel.locationId })
      .from(vessel)
      .where(inArray(vessel.id, vessels)))
      out.set(`vessel:${r.id}`, r.room);
  if (plants.length)
    for (const h of await tx
      .select({ plantId: placement.plantId, siteRoom: system.locationId, vesselRoom: vessel.locationId })
      .from(placement)
      .leftJoin(site, eq(site.id, placement.siteId))
      .leftJoin(system, eq(system.id, site.systemId))
      .leftJoin(vessel, eq(vessel.id, placement.vesselId))
      .where(and(inArray(placement.plantId, plants), isNull(placement.validTo)))) {
      const room = h.siteRoom ?? h.vesselRoom;
      if (room) out.set(`plant:${h.plantId}`, room);
    }
  return out;
}

/** A system or vessel moved rooms: equipment left in another room stops serving it. */
export async function pruneServesOf(tx: Executor, type: "system" | "vessel", ids: string[], roomId: string) {
  if (ids.length === 0) return;
  const elsewhere = tx.select({ id: equipment.id }).from(equipment).where(ne(equipment.locationId, roomId));
  const dropped = await tx
    .delete(equipmentServes)
    .where(
      and(
        eq(equipmentServes.targetType, type),
        inArray(equipmentServes.targetId, ids),
        inArray(equipmentServes.equipmentId, elsewhere),
      ),
    )
    .returning({ id: equipmentServes.equipmentId });
  await syncPeriods(
    tx,
    dropped.map((d) => d.id),
  );
}

/**
 * A rack moved rooms: its equipment moves with it and stops serving what isn't in the new room. Call it after the
 * rack's systems have moved, so serves of those stay.
 */
export async function moveRackEquipment(tx: Executor, rackId: string, roomId: string) {
  const moved = await tx
    .update(equipment)
    .set({ locationId: roomId })
    .where(eq(equipment.rackId, rackId))
    .returning({ id: equipment.id });
  if (moved.length === 0) return;
  const serves = await tx
    .select()
    .from(equipmentServes)
    .where(
      inArray(
        equipmentServes.equipmentId,
        moved.map((m) => m.id),
      ),
    );
  const rooms = await roomsOf(
    tx,
    serves.map((s) => ({ type: s.targetType as ServeTarget, id: s.targetId })),
  );
  for (const s of serves) {
    if (rooms.get(`${s.targetType}:${s.targetId}`) === roomId) continue;
    await tx
      .delete(equipmentServes)
      .where(
        and(
          eq(equipmentServes.equipmentId, s.equipmentId),
          eq(equipmentServes.targetType, s.targetType),
          eq(equipmentServes.targetId, s.targetId),
        ),
      );
  }
  await syncPeriods(
    tx,
    moved.map((m) => m.id),
  );
}

const serveKey = (s: { type: string; id: string }) => `${s.type}:${s.id}`;
/** Same set of serves, whatever the order (jsonb also reorders an object's keys, so never compare JSON text). */
const sameServes = (a: { type: string; id: string }[], b: { type: string; id: string }[]) =>
  a.length === b.length && a.map(serveKey).sort().join() === b.map(serveKey).sort().join();

/**
 * Starts a new electricity period for each equipment whose power, watts, hours, serves or in-use state now differ
 * from its latest period (costs read past days from the period they fell in). Call after every such change.
 */
export async function syncPeriods(tx: Executor, ids: string[]) {
  for (const id of new Set(ids)) {
    const [row] = await tx.select().from(equipment).where(eq(equipment.id, id));
    if (!row) continue;
    const serves = (await tx.select().from(equipmentServes).where(eq(equipmentServes.equipmentId, id)))
      .map((s) => ({ type: s.targetType, id: s.targetId }))
      .sort((a, b) => (serveKey(a) < serveKey(b) ? -1 : 1));
    const now = {
      active: row.status !== "retired",
      power: row.power,
      watts: row.watts,
      hoursPerDay: row.hoursPerDay,
      serves,
    };
    const [last] = await tx
      .select()
      .from(equipmentPeriod)
      .where(eq(equipmentPeriod.equipmentId, id))
      .orderBy(desc(equipmentPeriod.startsAt), desc(equipmentPeriod.id))
      .limit(1);
    const same =
      last &&
      last.active === now.active &&
      last.power === now.power &&
      last.watts === now.watts &&
      last.hoursPerDay === now.hoursPerDay &&
      sameServes(last.serves, now.serves);
    if (!same) await tx.insert(equipmentPeriod).values({ equipmentId: id, ...now });
  }
}

const dedupe = (serves: Serve[]) => [...new Map(serves.map((s) => [`${s.type}:${s.id}`, s])).values()];

async function writeServes(tx: Executor, equipmentId: string, serves: Serve[]) {
  await tx.delete(equipmentServes).where(eq(equipmentServes.equipmentId, equipmentId));
  if (serves.length) {
    await tx.insert(equipmentServes).values(serves.map((s) => ({ equipmentId, targetType: s.type, targetId: s.id })));
  }
}

export async function createEquipment(db: Db, input: EquipmentInput, today: string): Promise<EquipmentView> {
  return db.transaction(async (tx) => {
    const [room] = await tx
      .select({ id: location.id })
      .from(location)
      .where(eq(location.id, input.location_id))
      .for("share");
    if (!room) throw bad(EQUIPMENT_MESSAGES.unknownRoom);
    if (input.rack_id) await assertRack(tx, input.rack_id, input.location_id);
    const serves = dedupe(input.serves ?? []);
    await assertServes(tx, serves, input.location_id);
    const power = input.power ?? "fixed";
    const [row] = await tx
      .insert(equipment)
      .values({
        locationId: input.location_id,
        rackId: input.rack_id ?? null,
        kind: input.kind,
        name: input.name,
        power,
        watts: power === "none" ? null : (input.watts ?? null),
        hoursPerDay: power === "none" ? null : (input.hours_per_day ?? null),
        inUseSince: input.in_use_since ?? today,
        notes: input.notes || null,
      })
      .returning();
    await writeServes(tx, row!.id, serves);
    await syncPeriods(tx, [row!.id]);
    await record(tx, {
      action: "equipment.create",
      ...target(row!),
      placeId: row!.locationId,
      data: { kind: row!.kind, power: row!.power },
    });
    return one(tx, row!);
  });
}

async function roomName(tx: Executor, id: string, lock = false): Promise<string> {
  const q = tx.select({ name: location.name }).from(location).where(eq(location.id, id));
  const [row] = lock ? await q.for("share") : await q;
  if (!row) throw bad(EQUIPMENT_MESSAGES.unknownRoom);
  return row.name;
}

/**
 * Only serve targets new to this equipment are checked: ones it already has may have gone stale (a plant that died,
 * a system retired) and stay until the grower takes them off. A new room moves it: the rack clears unless one in the
 * new room is given, and what it served outside the new room is dropped.
 */
export async function patchEquipment(db: Db, id: string, input: EquipmentPatch): Promise<EquipmentView> {
  return db.transaction(async (tx) => {
    const old = await lockEquipment(tx, id);
    const roomId = input.location_id ?? old.locationId;
    const moved = roomId !== old.locationId;
    const moveNames = moved ? { from: await roomName(tx, old.locationId), to: await roomName(tx, roomId, true) } : null;
    const rackId = input.rack_id !== undefined ? input.rack_id : moved ? null : old.rackId;
    if (rackId && (input.rack_id || moved)) await assertRack(tx, rackId, roomId);

    const prev = (await tx.select().from(equipmentServes).where(eq(equipmentServes.equipmentId, id))).map(
      (s): Serve => ({ type: s.targetType as ServeTarget, id: s.targetId }),
    );
    const had = new Set(prev.map(serveKey));
    let next = input.serves ? dedupe(input.serves) : prev;
    await assertServes(
      tx,
      next.filter((s) => !had.has(serveKey(s))),
      roomId,
    );
    if (moved) {
      const rooms = await roomsOf(tx, next);
      next = next.filter((s) => rooms.get(serveKey(s)) === roomId);
    }

    const power = input.power ?? old.power;
    // Watts and hours sent while power is none are dropped, not refused: the edit form sends every field.
    const none = power === "none";
    const before = {
      location_id: old.locationId,
      rack_id: old.rackId,
      kind: old.kind,
      name: old.name,
      power: old.power,
      watts: old.watts,
      hours_per_day: old.hoursPerDay,
      in_use_since: old.inUseSince,
      notes: old.notes,
    };
    const after = {
      location_id: roomId,
      rack_id: rackId,
      kind: input.kind ?? old.kind,
      name: input.name ?? old.name,
      power,
      watts: none ? null : input.watts !== undefined ? input.watts : old.watts,
      hours_per_day: none ? null : input.hours_per_day !== undefined ? input.hours_per_day : old.hoursPerDay,
      in_use_since: input.in_use_since ?? old.inUseSince,
      notes: input.notes !== undefined ? input.notes || null : old.notes,
    };
    const [row] = await tx
      .update(equipment)
      .set({
        locationId: after.location_id,
        rackId: after.rack_id,
        kind: after.kind,
        name: after.name,
        power: after.power,
        watts: after.watts,
        hoursPerDay: after.hours_per_day,
        inUseSince: after.in_use_since,
        notes: after.notes,
      })
      .where(eq(equipment.id, id))
      .returning();
    const diff = changes(before, after, Object.keys(after) as (keyof typeof after)[]);
    const servesChanged = [...had].sort().join() !== next.map(serveKey).sort().join();
    if (servesChanged) await writeServes(tx, id, next);
    await syncPeriods(tx, [id]);
    if (diff || servesChanged) {
      await record(tx, {
        action: "equipment.update",
        ...target(row!),
        placeId: row!.locationId,
        data: { changes: { ...diff, ...(servesChanged && { serves: true }) }, ...(moveNames && { moved: moveNames }) },
      });
    }
    return one(tx, row!);
  });
}

async function setRetired(db: Db, id: string, retired: boolean): Promise<EquipmentView> {
  return db.transaction(async (tx) => {
    const old = await lockEquipment(tx, id);
    if ((old.status === "retired") === retired) return one(tx, old);
    const [row] = await tx
      .update(equipment)
      .set({ status: retired ? "retired" : "active", retiredAt: retired ? new Date() : null })
      .where(eq(equipment.id, id))
      .returning();
    await syncPeriods(tx, [id]);
    await record(tx, {
      action: retired ? "equipment.retire" : "equipment.restore",
      ...target(row!),
      placeId: row!.locationId,
    });
    return one(tx, row!);
  });
}

export const retireEquipment = (db: Db, id: string) => setRetired(db, id, true);
export const restoreEquipment = (db: Db, id: string) => setRetired(db, id, false);

export async function deleteEquipment(db: Db, photoDir: string, id: string): Promise<{ deleted: true }> {
  const files = await db.transaction(async (tx) => {
    const row = await lockEquipment(tx, id);
    const files = await dropLinkedLine(tx, { type: "equipment", id });
    await tx.delete(equipment).where(eq(equipment.id, id));
    await record(tx, { action: "equipment.delete", ...target(row), placeId: row.locationId });
    return files;
  });
  await removePhotoFiles(photoDir, files);
  return { deleted: true };
}
