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
