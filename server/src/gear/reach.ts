import type { ScopeTarget, ServeTarget } from "@rhizel/shared";
import { and, desc, eq, inArray, ne, or } from "drizzle-orm";
import type { Executor } from "../db/client.js";
import { equipment, equipmentPeriod, equipmentServes, system, vessel } from "../db/schema.js";

/**
 * What a device reaches, worked out from its stored scope (MZ areas design): `whole_room`, or picks that may name an
 * area. Periods and the costs engine only ever see the expansion (systems, vessels, plants), never an area.
 */
export type Serve = { type: ServeTarget; id: string };
export type ScopePick = { type: ScopeTarget; id: string };

export const serveKey = (s: { type: string; id: string }) => `${s.type}:${s.id}`;
const byKey = (a: { type: string; id: string }, b: { type: string; id: string }) =>
  serveKey(a) < serveKey(b) ? -1 : serveKey(a) > serveKey(b) ? 1 : 0;

/** Same set of serves, whatever the order (jsonb also reorders an object's keys, so never compare JSON text). */
export const sameServes = (a: { type: string; id: string }[], b: { type: string; id: string }[]) =>
  a.length === b.length && a.map(serveKey).sort().join() === b.map(serveKey).sort().join();

/** The live members of areas now: systems that aren't retired, vessels that are active. */
export async function areaMembers(tx: Executor, areaIds: string[]): Promise<Map<string, Serve[]>> {
  const out = new Map<string, Serve[]>();
  if (areaIds.length === 0) return out;
  const add = (areaId: string | null, s: Serve) => {
    if (!areaId) return;
    const list = out.get(areaId) ?? [];
    list.push(s);
    out.set(areaId, list);
  };
  const [systems, vessels] = await Promise.all([
    tx
      .select({ id: system.id, areaId: system.areaId })
      .from(system)
      .where(and(inArray(system.areaId, areaIds), ne(system.status, "retired"))),
    tx
      .select({ id: vessel.id, areaId: vessel.areaId })
      .from(vessel)
      .where(and(inArray(vessel.areaId, areaIds), eq(vessel.status, "active"))),
  ]);
  for (const s of systems) add(s.areaId, { type: "system", id: s.id });
  for (const v of vessels) add(v.areaId, { type: "vessel", id: v.id });
  return out;
}

/**
 * What each device reaches now, in a fixed number of queries. Whole room: nothing (a room cost). Otherwise its
 * picked systems, vessels and plants as stored (stale ones stay until the grower unticks them) plus the live members
 * of each picked area; deduplicated, sorted, never an area.
 */
export async function reachOfMany(
  tx: Executor,
  rows: { id: string; wholeRoom: boolean }[],
): Promise<Map<string, Serve[]>> {
  const out = new Map<string, Serve[]>(rows.map((r) => [r.id, []]));
  const ids = rows.filter((r) => !r.wholeRoom).map((r) => r.id);
  if (ids.length === 0) return out;
  const picks = await tx.select().from(equipmentServes).where(inArray(equipmentServes.equipmentId, ids));
  const areaIds = [...new Set(picks.filter((p) => p.targetType === "area").map((p) => p.targetId))];
  const members = await areaMembers(tx, areaIds);
  const sets = new Map<string, Map<string, Serve>>();
  for (const p of picks) {
    const set = sets.get(p.equipmentId) ?? new Map<string, Serve>();
    sets.set(p.equipmentId, set);
    const list: Serve[] =
      p.targetType === "area"
        ? (members.get(p.targetId) ?? [])
        : [{ type: p.targetType as ServeTarget, id: p.targetId }];
    for (const s of list) set.set(serveKey(s), s);
  }
  for (const [id, set] of sets) out.set(id, [...set.values()].sort(byKey));
  return out;
}

export async function reachOf(tx: Executor, row: { id: string; wholeRoom: boolean }): Promise<Serve[]> {
  return (await reachOfMany(tx, [row])).get(row.id) ?? [];
}

/**
 * Starts a new electricity period for each equipment whose power, watts, hours, reach or in-use state now differ
 * from its latest period (costs read past days from the period they fell in). Call after every such change.
 */
export async function syncPeriods(tx: Executor, ids: string[]) {
  for (const id of new Set(ids)) {
    const [row] = await tx.select().from(equipment).where(eq(equipment.id, id));
    if (!row) continue;
    const now = {
      active: row.status !== "retired",
      power: row.power,
      watts: row.watts,
      hoursPerDay: row.hoursPerDay,
      serves: await reachOf(tx, row),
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

/**
 * Something that may change what devices reach happened (an item moved in or out of an area, was retired, archived,
 * changed room; an area went). Re-syncs every device (any status, not whole room) that picks one of these directly,
 * picks one of the given areas, or picks the area a given system or vessel stands in now. A move passes the old and
 * the new area itself: the item's current area is only the new one.
 */
export async function reachChanged(
  tx: Executor,
  on: { areas?: (string | null)[]; systems?: string[]; vessels?: string[]; plants?: string[] },
): Promise<void> {
  const systems = on.systems ?? [];
  const vessels = on.vessels ?? [];
  const plants = on.plants ?? [];
  const areas = new Set((on.areas ?? []).filter((a): a is string => !!a));
  if (systems.length) {
    for (const r of await tx.select({ a: system.areaId }).from(system).where(inArray(system.id, systems)))
      if (r.a) areas.add(r.a);
  }
  if (vessels.length) {
    for (const r of await tx.select({ a: vessel.areaId }).from(vessel).where(inArray(vessel.id, vessels)))
      if (r.a) areas.add(r.a);
  }
  const hit = (type: ScopeTarget, ids: string[]) =>
    ids.length ? [and(eq(equipmentServes.targetType, type), inArray(equipmentServes.targetId, ids))] : [];
  const conds = [
    ...hit("system", systems),
    ...hit("vessel", vessels),
    ...hit("plant", plants),
    ...hit("area", [...areas]),
  ];
  if (conds.length === 0) return;
  const found = await tx
    .selectDistinct({ id: equipmentServes.equipmentId })
    .from(equipmentServes)
    .innerJoin(equipment, eq(equipment.id, equipmentServes.equipmentId))
    .where(and(eq(equipment.wholeRoom, false), or(...conds)));
  await syncPeriods(tx, found.map((f) => f.id).sort());
}

/**
 * An area pick that can't stay (its area is deleted, its device or the device's rack moves rooms) becomes picks of the
 * area's members as they were just before (`members`, read before the change), keeping only those still valid for the
 * device now: in its room, a system not retired, a vessel active. With `areaIds`, only picks of those areas; without,
 * every area pick of the devices. Returns the devices whose picks changed (sync their periods).
 */
export async function convertAreaPicks(
  tx: Executor,
  equipmentIds: string[],
  members: Map<string, Serve[]>,
  areaIds?: string[],
): Promise<string[]> {
  if (equipmentIds.length === 0 || (areaIds && areaIds.length === 0)) return [];
  const picks = await tx
    .select()
    .from(equipmentServes)
    .where(
      and(
        inArray(equipmentServes.equipmentId, equipmentIds),
        eq(equipmentServes.targetType, "area"),
        areaIds ? inArray(equipmentServes.targetId, areaIds) : undefined,
      ),
    );
  if (picks.length === 0) return [];
  const devices = new Map(
    (
      await tx
        .select({ id: equipment.id, room: equipment.locationId })
        .from(equipment)
        .where(
          inArray(
            equipment.id,
            picks.map((p) => p.equipmentId),
          ),
        )
    ).map((d) => [d.id, d.room]),
  );
  const wanted = picks.flatMap((p) => members.get(p.targetId) ?? []);
  const ids = (type: ServeTarget) => [...new Set(wanted.filter((m) => m.type === type).map((m) => m.id))];
  const live = new Map<string, string>();
  const [systems, vessels] = [ids("system"), ids("vessel")];
  if (systems.length)
    for (const r of await tx
      .select({ id: system.id, room: system.locationId })
      .from(system)
      .where(and(inArray(system.id, systems), ne(system.status, "retired"))))
      live.set(`system:${r.id}`, r.room);
  if (vessels.length)
    for (const r of await tx
      .select({ id: vessel.id, room: vessel.locationId })
      .from(vessel)
      .where(and(inArray(vessel.id, vessels), eq(vessel.status, "active"))))
      live.set(`vessel:${r.id}`, r.room);
  for (const p of picks) {
    await tx
      .delete(equipmentServes)
      .where(
        and(
          eq(equipmentServes.equipmentId, p.equipmentId),
          eq(equipmentServes.targetType, "area"),
          eq(equipmentServes.targetId, p.targetId),
        ),
      );
    const room = devices.get(p.equipmentId);
    const keep = (members.get(p.targetId) ?? []).filter((m) => live.get(serveKey(m)) === room);
    if (keep.length)
      await tx
        .insert(equipmentServes)
        .values(keep.map((m) => ({ equipmentId: p.equipmentId, targetType: m.type, targetId: m.id })))
        .onConflictDoNothing();
  }
  return [...new Set(picks.map((p) => p.equipmentId))];
}

/** The areas a device picks (to snapshot their members before a change that ends those picks). */
export async function areaPicksOf(tx: Executor, equipmentIds: string[]): Promise<string[]> {
  if (equipmentIds.length === 0) return [];
  const rows = await tx
    .selectDistinct({ id: equipmentServes.targetId })
    .from(equipmentServes)
    .where(and(inArray(equipmentServes.equipmentId, equipmentIds), eq(equipmentServes.targetType, "area")));
  return rows.map((r) => r.id);
}
