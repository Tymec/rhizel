import {
  type AffectsEntry,
  type AffectsQuery,
  BADGE_KINDS,
  type BadgeKind,
  EQUIPMENT_KINDS,
  type EquipmentKind,
  type EquipmentReach,
  type GearBadge,
  type HeatedBy,
  type ReachItem,
  type ScopeTarget,
  type ServeTarget,
} from "@rhizel/shared";
import { and, count, desc, eq, inArray, isNull, ne, or } from "drizzle-orm";
import { settleHeatTasks } from "../care/heatTasks.js";
import { clockNow } from "../clock.js";
import type { Executor } from "../db/client.js";
import {
  area,
  equipment,
  equipmentPeriod,
  equipmentServes,
  lightBeside,
  location,
  placement,
  plant,
  seedBatch,
  site,
  system,
  vessel,
} from "../db/schema.js";
import { NotFoundError } from "../errors.js";
import { usedWatts } from "./energy.js";
import { plugsOf, probesOf } from "./plugHooks.js";

/**
 * What a device reaches, worked out from its stored scope (MZ areas design): `whole_room`, or picks that may name an
 * area. Periods and the costs engine only ever see the expansion (systems, vessels, plants), never an area.
 */
export type Serve = { type: ServeTarget; id: string };

export const serveKey = (s: { type: string; id: string }) => `${s.type}:${s.id}`;
const byKey = (a: { type: string; id: string }, b: { type: string; id: string }) =>
  serveKey(a) < serveKey(b) ? -1 : serveKey(a) > serveKey(b) ? 1 : 0;

/** Same set of serves, whatever the order (jsonb also reorders an object's keys, so never compare JSON text). */
const sameServes = (a: { type: string; id: string }[], b: { type: string; id: string }[]) =>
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
 * Drops a plant pick whose system or vessel the picks already cover (picked itself, or standing in a picked area):
 * it would be split twice. The same rule as the equipment form's.
 */
export async function dropRedundantPlants<T extends { type: string; id: string }>(
  tx: Executor,
  serves: T[],
): Promise<T[]> {
  const plants = serves.filter((s) => s.type === "plant").map((s) => s.id);
  if (plants.length === 0) return serves;
  const members = await areaMembers(
    tx,
    serves.filter((s) => s.type === "area").map((s) => s.id),
  );
  const covered = new Set([...serves.map(serveKey), ...[...members.values()].flat().map(serveKey)]);
  const homes = await tx
    .select({ plantId: placement.plantId, systemId: site.systemId, vesselId: placement.vesselId })
    .from(placement)
    .leftJoin(site, eq(site.id, placement.siteId))
    .where(and(inArray(placement.plantId, plants), isNull(placement.validTo)));
  const redundant = new Set(
    homes
      .filter((h) => covered.has(h.systemId ? `system:${h.systemId}` : `vessel:${h.vesselId}`))
      .map((h) => `plant:${h.plantId}`),
  );
  return serves.filter((s) => !redundant.has(serveKey(s)));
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

async function reachOf(tx: Executor, row: { id: string; wholeRoom: boolean }): Promise<Serve[]> {
  return (await reachOfMany(tx, [row])).get(row.id) ?? [];
}

/**
 * A period written before `used_watts` (null) matches while the estimate still equals its `watts`: the first sync
 * after the migration adds no period. Otherwise used watts compare as numbers.
 */
function sameUsed(
  last: { watts: number | null; usedWatts: number | null },
  now: { watts: number | null; usedWatts: number | null },
) {
  return (last.usedWatts ?? last.watts) === (now.usedWatts ?? now.watts);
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
      usedWatts: usedWatts(row),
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
      sameUsed(last, now) &&
      sameServes(last.serves, now.serves);
    if (same) continue;
    // Always after the last one: two at the very same moment would have no order.
    const startsAt = new Date(Math.max(clockNow().getTime(), last ? last.startsAt.getTime() + 1 : 0));
    await tx.insert(equipmentPeriod).values({ equipmentId: id, ...now, startsAt });
  }
  await settleHeatTasks(tx);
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

// ------------------------------------------------------------------------------------------ views and tags

type Device = { id: string; wholeRoom: boolean; locationId: string };

/** Where each placed plant is now: its home (the system of its site, or its vessel) and that home's room. */
async function plantHomes(tx: Executor, plantIds: string[]): Promise<Map<string, { home: Serve; room: string }>> {
  const out = new Map<string, { home: Serve; room: string }>();
  if (plantIds.length === 0) return out;
  const rows = await tx
    .select({
      plantId: placement.plantId,
      systemId: system.id,
      systemRoom: system.locationId,
      vesselId: vessel.id,
      vesselRoom: vessel.locationId,
    })
    .from(placement)
    .leftJoin(site, eq(site.id, placement.siteId))
    .leftJoin(system, eq(system.id, site.systemId))
    .leftJoin(vessel, eq(vessel.id, placement.vesselId))
    .where(and(inArray(placement.plantId, plantIds), isNull(placement.validTo)));
  for (const r of rows) {
    if (r.systemId) out.set(r.plantId, { home: { type: "system", id: r.systemId }, room: r.systemRoom! });
    else if (r.vesselId) out.set(r.plantId, { home: { type: "vessel", id: r.vesselId }, room: r.vesselRoom! });
  }
  return out;
}

/** The room each system or vessel is in now. */
async function roomsOfItems(tx: Executor, items: Serve[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const ids = (type: ServeTarget) => [...new Set(items.filter((i) => i.type === type).map((i) => i.id))];
  const [systems, vessels] = [ids("system"), ids("vessel")];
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
  return out;
}

/**
 * Of each device's beside tags, the ones valid now: things it reaches (picked, in a picked area, a plant inside a
 * reached system or vessel) or, for a whole-room device, anything in its room.
 */
export async function validBeside(
  tx: Executor,
  devices: Device[],
  tags: Map<string, Serve[]>,
): Promise<Map<string, Serve[]>> {
  const out = new Map<string, Serve[]>();
  const all = [...tags.values()].flat();
  if (all.length === 0) return out;
  const reach = await reachOfMany(tx, devices);
  const homes = await plantHomes(
    tx,
    all.filter((t) => t.type === "plant").map((t) => t.id),
  );
  const rooms = await roomsOfItems(tx, all);
  for (const d of devices) {
    const reached = new Set((reach.get(d.id) ?? []).map(serveKey));
    const ok = (tags.get(d.id) ?? []).filter((t) => {
      if (d.wholeRoom) return (t.type === "plant" ? homes.get(t.id)?.room : rooms.get(serveKey(t))) === d.locationId;
      if (reached.has(serveKey(t))) return true;
      const home = t.type === "plant" ? homes.get(t.id)?.home : undefined;
      return !!home && reached.has(serveKey(home));
    });
    out.set(d.id, ok);
  }
  return out;
}

/** Each device's stored beside tags. */
export async function besideOf(tx: Executor, ids: string[]): Promise<Map<string, Serve[]>> {
  const out = new Map<string, Serve[]>();
  if (ids.length === 0) return out;
  for (const r of await tx.select().from(lightBeside).where(inArray(lightBeside.equipmentId, ids))) {
    const list = out.get(r.equipmentId) ?? [];
    list.push({ type: r.targetType as ServeTarget, id: r.targetId });
    out.set(r.equipmentId, list);
  }
  return out;
}

/** Replaces a light's beside tags. Never touches periods: under or beside doesn't change money. */
export async function writeBeside(tx: Executor, equipmentId: string, tags: Serve[]) {
  await tx.delete(lightBeside).where(eq(lightBeside.equipmentId, equipmentId));
  if (tags.length)
    await tx
      .insert(lightBeside)
      .values(tags.map((t) => ({ equipmentId, targetType: t.type, targetId: t.id })))
      .onConflictDoNothing();
}

/** Names of systems, vessels and plants. */
async function namesOf(tx: Executor, items: Serve[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const tables = { system, vessel, plant } as const;
  await Promise.all(
    (Object.keys(tables) as ServeTarget[]).map(async (type) => {
      const ids = [...new Set(items.filter((i) => i.type === type).map((i) => i.id))];
      if (ids.length === 0) return;
      const t = tables[type];
      for (const r of await tx.select({ id: t.id, name: t.name }).from(t).where(inArray(t.id, ids)))
        out.set(`${type}:${r.id}`, r.name);
    }),
  );
  return out;
}

/** Plants placed now in these systems and vessels, by home key. */
async function plantsIn(tx: Executor, homes: Serve[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  const add = (k: string, id: string) => out.set(k, [...(out.get(k) ?? []), id]);
  const systems = homes.filter((h) => h.type === "system").map((h) => h.id);
  const vessels = homes.filter((h) => h.type === "vessel").map((h) => h.id);
  if (systems.length)
    for (const r of await tx
      .select({ home: site.systemId, plantId: placement.plantId })
      .from(placement)
      .innerJoin(site, eq(site.id, placement.siteId))
      .where(and(isNull(placement.validTo), inArray(site.systemId, systems))))
      add(`system:${r.home}`, r.plantId);
  if (vessels.length)
    for (const r of await tx
      .select({ home: placement.vesselId, plantId: placement.plantId })
      .from(placement)
      .where(and(isNull(placement.validTo), inArray(placement.vesselId, vessels))))
      add(`vessel:${r.home}`, r.plantId);
  return out;
}

/** What's in each room now: live systems and vessels, and plants placed in it. */
async function roomCounts(tx: Executor, roomIds: string[]) {
  const out = new Map<string, { systems: number; vessels: number; plants: number }>();
  if (roomIds.length === 0) return out;
  const get = (id: string) => {
    const c = out.get(id) ?? { systems: 0, vessels: 0, plants: 0 };
    out.set(id, c);
    return c;
  };
  const [systems, vessels, inSystems, inVessels] = await Promise.all([
    tx
      .select({ room: system.locationId, n: count() })
      .from(system)
      .where(and(inArray(system.locationId, roomIds), ne(system.status, "retired")))
      .groupBy(system.locationId),
    tx
      .select({ room: vessel.locationId, n: count() })
      .from(vessel)
      .where(and(inArray(vessel.locationId, roomIds), eq(vessel.status, "active")))
      .groupBy(vessel.locationId),
    tx
      .select({ room: system.locationId, n: count() })
      .from(placement)
      .innerJoin(site, eq(site.id, placement.siteId))
      .innerJoin(system, eq(system.id, site.systemId))
      .where(and(isNull(placement.validTo), inArray(system.locationId, roomIds)))
      .groupBy(system.locationId),
    tx
      .select({ room: vessel.locationId, n: count() })
      .from(placement)
      .innerJoin(vessel, eq(vessel.id, placement.vesselId))
      .where(and(isNull(placement.validTo), inArray(vessel.locationId, roomIds)))
      .groupBy(vessel.locationId),
  ]);
  for (const r of systems) get(r.room).systems = r.n;
  for (const r of vessels) get(r.room).vessels = r.n;
  for (const r of [...inSystems, ...inVessels]) get(r.room).plants += r.n;
  return out;
}

/**
 * Each device's view of what it reaches now and its valid beside tags, in a fixed number of queries. Picked things are
 * listed at the top level, picked areas with their live members.
 */
export async function reachViews(
  tx: Executor,
  devices: Device[],
): Promise<Map<string, { reaches: EquipmentReach; beside: Serve[] }>> {
  const out = new Map<string, { reaches: EquipmentReach; beside: Serve[] }>();
  if (devices.length === 0) return out;
  const ids = devices.map((d) => d.id);
  const picked = devices.filter((d) => !d.wholeRoom).map((d) => d.id);
  const picks = picked.length
    ? await tx.select().from(equipmentServes).where(inArray(equipmentServes.equipmentId, picked))
    : [];
  const areaIds = [...new Set(picks.filter((p) => p.targetType === "area").map((p) => p.targetId))];
  const [members, areaRows, beside, counts] = await Promise.all([
    areaMembers(tx, areaIds),
    areaIds.length ? tx.select({ id: area.id, name: area.name }).from(area).where(inArray(area.id, areaIds)) : [],
    besideOf(tx, ids),
    roomCounts(tx, [...new Set(devices.filter((d) => d.wholeRoom).map((d) => d.locationId))]),
  ]);
  const areaName = new Map(areaRows.map((a) => [a.id, a.name]));
  const valid = await validBeside(tx, devices, beside);
  const reach = await reachOfMany(tx, devices);
  const things = [
    ...picks.filter((p) => p.targetType !== "area").map((p) => ({ type: p.targetType as ServeTarget, id: p.targetId })),
    ...[...members.values()].flat(),
  ];
  const [names, inside] = await Promise.all([namesOf(tx, things), plantsIn(tx, [...reach.values()].flat())]);
  for (const d of devices) {
    const tags = new Set((valid.get(d.id) ?? []).map(serveKey));
    const item = (s: Serve): ReachItem => ({ ...s, name: names.get(serveKey(s)) ?? "", beside: tags.has(serveKey(s)) });
    const byName = (a: ReachItem, b: ReachItem) => a.name.localeCompare(b.name);
    const mine = picks.filter((p) => p.equipmentId === d.id);
    const reached = reach.get(d.id) ?? [];
    const plants = new Set([
      ...reached.filter((r) => r.type === "plant").map((r) => r.id),
      ...reached.flatMap((r) => inside.get(serveKey(r)) ?? []),
    ]);
    out.set(d.id, {
      beside: valid.get(d.id) ?? [],
      reaches: d.wholeRoom
        ? {
            whole_room: true,
            counts: counts.get(d.locationId) ?? { systems: 0, vessels: 0, plants: 0 },
            areas: [],
            items: [],
          }
        : {
            whole_room: false,
            counts: {
              systems: reached.filter((r) => r.type === "system").length,
              vessels: reached.filter((r) => r.type === "vessel").length,
              plants: plants.size,
            },
            areas: mine
              .filter((p) => p.targetType === "area")
              .map((p) => ({
                id: p.targetId,
                name: areaName.get(p.targetId) ?? "",
                items: (members.get(p.targetId) ?? []).map(item).sort(byName),
              }))
              .sort((a, b) => a.name.localeCompare(b.name)),
            items: mine
              .filter((p) => p.targetType !== "area")
              .map((p) => item({ type: p.targetType as ServeTarget, id: p.targetId }))
              .sort(byName),
          },
    });
  }
  return out;
}

// ------------------------------------------------------------------------------------------ what affects it

export type Spot = { home: Serve; room: string; area: string | null; plant: string | null };

/** Where a plant, system, vessel or batch stands now; null when it reaches nothing (ended, retired, archived, unplaced). */
export async function spotOf(tx: Executor, q: { type: AffectsQuery["type"]; id: string }): Promise<Spot | null> {
  if (q.type === "batch") {
    const [b] = await tx.select({ vesselId: seedBatch.vesselId }).from(seedBatch).where(eq(seedBatch.id, q.id));
    if (!b) throw new NotFoundError("No such batch");
    return spotOf(tx, { type: "vessel", id: b.vesselId });
  }
  if (q.type === "system") {
    const [s] = await tx
      .select({ room: system.locationId, area: system.areaId, status: system.status })
      .from(system)
      .where(eq(system.id, q.id));
    if (!s) throw new NotFoundError("No such system");
    return s.status === "retired"
      ? null
      : { home: { type: "system", id: q.id }, room: s.room, area: s.area, plant: null };
  }
  if (q.type === "vessel") {
    const [v] = await tx
      .select({ room: vessel.locationId, area: vessel.areaId, status: vessel.status })
      .from(vessel)
      .where(eq(vessel.id, q.id));
    if (!v) throw new NotFoundError("No such vessel");
    return v.status !== "active"
      ? null
      : { home: { type: "vessel", id: q.id }, room: v.room, area: v.area, plant: null };
  }
  const [p] = await tx.select({ status: plant.status }).from(plant).where(eq(plant.id, q.id));
  if (!p) throw new NotFoundError("No such plant");
  if (p.status !== "alive") return null;
  const [h] = await tx
    .select({
      systemId: system.id,
      systemRoom: system.locationId,
      systemArea: system.areaId,
      vesselId: vessel.id,
      vesselRoom: vessel.locationId,
      vesselArea: vessel.areaId,
    })
    .from(placement)
    .leftJoin(site, eq(site.id, placement.siteId))
    .leftJoin(system, eq(system.id, site.systemId))
    .leftJoin(vessel, eq(vessel.id, placement.vesselId))
    .where(and(eq(placement.plantId, q.id), isNull(placement.validTo)));
  if (h?.systemId)
    return { home: { type: "system", id: h.systemId }, room: h.systemRoom!, area: h.systemArea, plant: q.id };
  if (h?.vesselId)
    return { home: { type: "vessel", id: h.vesselId }, room: h.vesselRoom!, area: h.vesselArea, plant: q.id };
  return null;
}

/**
 * The active equipment in a thing's room that reaches it now, one entry per device with the most specific way: a pick
 * on the plant, on its system or vessel, on its area, or the whole room. Lights say whether it sits under or beside.
 */
export const affectsOf = async (tx: Executor, q: AffectsQuery): Promise<AffectsEntry[]> =>
  // A camera looks at things, it does nothing to them.
  (await reachingOf(tx, q)).filter((a) => a.equipment.kind !== "camera");

/** `affectsOf` with the cameras that look at the thing. */
export async function reachingOf(tx: Executor, q: AffectsQuery): Promise<AffectsEntry[]> {
  const spot = await spotOf(tx, q);
  if (!spot) return [];
  const devices = await tx
    .select()
    .from(equipment)
    .where(and(eq(equipment.locationId, spot.room), eq(equipment.status, "active")));
  if (devices.length === 0) return [];
  const ids = devices.map((d) => d.id);
  const keys = [
    ...(spot.plant ? [`plant:${spot.plant}`] : []),
    serveKey(spot.home),
    ...(spot.area ? [`area:${spot.area}`] : []),
  ];
  const picks = await tx
    .select()
    .from(equipmentServes)
    .where(
      and(
        inArray(equipmentServes.equipmentId, ids),
        or(
          ...keys.map((k) => {
            const [type, id] = k.split(":") as [string, string];
            return and(eq(equipmentServes.targetType, type), eq(equipmentServes.targetId, id));
          }),
        ),
      ),
    );
  const tags = new Set(
    (await tx.select().from(lightBeside).where(inArray(lightBeside.equipmentId, ids))).map(
      (b) => `${b.equipmentId}|${b.targetType}:${b.targetId}`,
    ),
  );
  const [names, [room], [areaRow]] = await Promise.all([
    namesOf(tx, [...(spot.plant ? [{ type: "plant" as const, id: spot.plant }] : []), spot.home]),
    tx.select({ name: location.name }).from(location).where(eq(location.id, spot.room)),
    spot.area ? tx.select({ name: area.name }).from(area).where(eq(area.id, spot.area)) : Promise.resolve([]),
  ]);
  const viaName = (via: AffectsEntry["via"]) =>
    via === "room"
      ? (room?.name ?? "")
      : via === "area"
        ? (areaRow?.name ?? "")
        : (names.get(via === "plant" ? `plant:${spot.plant}` : serveKey(spot.home)) ?? "");
  const out: AffectsEntry[] = [];
  for (const d of devices) {
    const mine = new Set(picks.filter((p) => p.equipmentId === d.id).map((p) => `${p.targetType}:${p.targetId}`));
    const via: AffectsEntry["via"] | null =
      !d.wholeRoom && spot.plant && mine.has(`plant:${spot.plant}`)
        ? "plant"
        : !d.wholeRoom && mine.has(serveKey(spot.home))
          ? spot.home.type
          : !d.wholeRoom && spot.area && mine.has(`area:${spot.area}`)
            ? "area"
            : d.wholeRoom
              ? "room"
              : null;
    if (!via) continue;
    // The system's or vessel's tag only counts while the device reaches it too (a stale tag is ignored, as in views).
    const reachesHome = d.wholeRoom || mine.has(serveKey(spot.home)) || (!!spot.area && mine.has(`area:${spot.area}`));
    const beside =
      (spot.plant && tags.has(`${d.id}|plant:${spot.plant}`)) ||
      (reachesHome && tags.has(`${d.id}|${serveKey(spot.home)}`));
    out.push({
      equipment: {
        id: d.id,
        name: d.name,
        kind: d.kind as EquipmentKind,
        watts: d.watts,
        hours_per_day: d.hoursPerDay,
      },
      via,
      via_name: viaName(via),
      ...(d.kind === "light" && { position: beside ? ("beside" as const) : ("under" as const) }),
    });
  }
  const rank = (k: string) => EQUIPMENT_KINDS.indexOf(k as EquipmentKind);
  return out.sort(
    (a, b) => rank(a.equipment.kind) - rank(b.equipment.kind) || a.equipment.name.localeCompare(b.equipment.name),
  );
}

// ------------------------------------------------------------------------------------------ gear icons, heated

type GearTarget = { type: "vessel" | "system" | "plant" | "batch"; id: string };
export type Gear = { gear: GearBadge[]; heated: HeatedBy | null };

/**
 * What reaches each target now, for its gear icons and its `heated` answer, in a fixed number of queries. Only active
 * equipment of the badge kinds standing in the thing's room counts. A vessel or system is reached by a pick on it or on
 * its area; a batch by its vessel; a plant by a pick on it, on its vessel or system, or on their area; anything placed
 * also by the room's whole-room equipment (flagged). Beside tags are for lights and never count. Within a kind the
 * nearest comes first (plant, then vessel or system, then area, then room), then the name A to Z. `heated` is the
 * first heater that isn't whole-room. Keyed "type:id".
 */
export async function gearOf(tx: Executor, targets: GearTarget[]): Promise<Map<string, Gear>> {
  const out = new Map<string, Gear>();
  if (targets.length === 0) return out;
  const ids = (type: GearTarget["type"]) => [...new Set(targets.filter((x) => x.type === type).map((x) => x.id))];
  // What each target stands on: its home thing, plus its own plant pick key.
  const batchIds = ids("batch");
  const batches = batchIds.length
    ? await tx
        .select({ id: seedBatch.id, vesselId: seedBatch.vesselId })
        .from(seedBatch)
        .where(and(inArray(seedBatch.id, batchIds), eq(seedBatch.status, "active")))
    : [];
  const batchVessel = new Map(batches.map((b) => [b.id, b.vesselId]));
  const plantIds = ids("plant");
  const plants = plantIds.length
    ? await tx
        .select({ id: plant.id, systemId: site.systemId, vesselId: placement.vesselId })
        .from(plant)
        .leftJoin(placement, and(eq(placement.plantId, plant.id), isNull(placement.validTo)))
        .leftJoin(site, eq(site.id, placement.siteId))
        .where(and(inArray(plant.id, plantIds), eq(plant.status, "alive")))
    : [];
  const plantHome = new Map(
    plants.map((p) => [
      p.id,
      p.systemId
        ? ({ type: "system", id: p.systemId } as const)
        : p.vesselId
          ? ({ type: "vessel", id: p.vesselId } as const)
          : null,
    ]),
  );
  const systemIds = new Set(ids("system"));
  const vesselIds = new Set([...ids("vessel"), ...batchVessel.values()]);
  for (const h of plantHome.values()) if (h) (h.type === "system" ? systemIds : vesselIds).add(h.id);
  const [systems, vessels, devices] = await Promise.all([
    systemIds.size
      ? tx
          .select({ id: system.id, room: system.locationId, area: system.areaId, status: system.status })
          .from(system)
          .where(inArray(system.id, [...systemIds]))
      : [],
    vesselIds.size
      ? tx
          .select({ id: vessel.id, room: vessel.locationId, area: vessel.areaId, status: vessel.status })
          .from(vessel)
          .where(inArray(vessel.id, [...vesselIds]))
      : [],
    tx
      .select()
      .from(equipment)
      .where(and(inArray(equipment.kind, [...BADGE_KINDS]), eq(equipment.status, "active"))),
  ]);
  if (devices.length === 0) return out;
  const pickable = devices.filter((d) => !d.wholeRoom).map((d) => d.id);
  const picks = pickable.length
    ? await tx.select().from(equipmentServes).where(inArray(equipmentServes.equipmentId, pickable))
    : [];
  const picked = new Map<string, Set<string>>();
  for (const p of picks) {
    const set = picked.get(`${p.targetType}:${p.targetId}`) ?? new Set<string>();
    set.add(p.equipmentId);
    picked.set(`${p.targetType}:${p.targetId}`, set);
  }
  type Spot = { room: string; area: string | null };
  const spots = new Map<string, Spot>([
    ...systems.filter((s) => s.status !== "retired").map((s) => [`system:${s.id}`, s] as const),
    ...vessels.filter((v) => v.status === "active").map((v) => [`vessel:${v.id}`, v] as const),
  ]);
  const byId = new Map(devices.map((d) => [d.id, d]));
  const roomWide = devices.filter((d) => d.wholeRoom);
  const order = (kind: string) => BADGE_KINDS.indexOf(kind as BadgeKind);

  type Found = { device: (typeof devices)[number]; rank: number; shown: boolean };
  const found = new Map<string, Found[]>();
  for (const x of targets) {
    const k = `${x.type}:${x.id}`;
    const home =
      x.type === "batch"
        ? ({ type: "vessel", id: batchVessel.get(x.id) ?? "" } as const)
        : x.type === "plant"
          ? plantHome.get(x.id)
          : x;
    const spot = home && home.type !== "plant" ? spots.get(`${home.type}:${home.id}`) : undefined;
    const places = [
      ...(x.type === "plant" && plantHome.has(x.id) ? [{ rank: 0, key: k }] : []),
      ...(spot && home ? [{ rank: 1, key: `${home.type}:${home.id}` }] : []),
      ...(spot?.area ? [{ rank: 2, key: `area:${spot.area}` }] : []),
    ];
    const mine = new Map<string, Found>();
    for (const pl of places)
      for (const id of picked.get(pl.key) ?? []) {
        const device = byId.get(id);
        // An unplaced plant keeps its own picks (they still warm it) but stands in no room, so it shows no icons.
        if (!device || mine.has(id) || (spot && device.locationId !== spot.room)) continue;
        mine.set(id, { device, rank: pl.rank, shown: !!spot });
      }
    if (spot)
      for (const device of roomWide)
        if (device.locationId === spot.room) mine.set(device.id, { device, rank: 3, shown: true });
    if (mine.size === 0) continue;
    found.set(
      k,
      [...mine.values()].sort(
        (a, b) =>
          order(a.device.kind) - order(b.device.kind) ||
          a.rank - b.rank ||
          (a.device.name < b.device.name ? -1 : a.device.name > b.device.name ? 1 : 0) ||
          (a.device.id < b.device.id ? -1 : 1),
      ),
    );
  }

  const warming = new Map<string, string>();
  for (const [k, list] of found) {
    const heater = list.find((f) => f.device.kind === "heater" && !f.device.wholeRoom);
    if (heater) warming.set(k, heater.device.id);
  }
  const now = clockNow();
  const [plugs, probes] = await Promise.all([
    plugsOf(tx, [...new Set([...found.values()].flat().map((f) => f.device.id))], now),
    probesOf(tx, [...new Set(warming.values())], now),
  ]);
  for (const [k, list] of found) {
    const h = byId.get(warming.get(k) ?? "");
    out.set(k, {
      gear: list
        .filter((f) => f.shown)
        .map(({ device: d }) => {
          const plug = plugs.get(d.id);
          return {
            equipment_id: d.id,
            kind: d.kind as BadgeKind,
            name: d.name,
            whole_room: d.wholeRoom,
            // A plug that has gone quiet says nothing: only a fresh "off" counts.
            off: plug?.on === false && !plug.stale,
            setpoint_c: d.kind === "heater" ? d.setpointC : null,
          };
        }),
      heated: h
        ? {
            equipment_id: h.id,
            name: h.name,
            setpoint_c: h.setpointC,
            probe_c: probes.get(h.id)?.value ?? null,
            probe_time: probes.get(h.id)?.time ?? null,
          }
        : null,
    });
  }
  return out;
}

/** The heater that warms each target now (never a whole-room one); a target nothing warms has no entry. */
export async function heatedBy(tx: Executor, targets: GearTarget[]): Promise<Map<string, HeatedBy>> {
  const out = new Map<string, HeatedBy>();
  for (const [k, v] of await gearOf(tx, targets)) if (v.heated) out.set(k, v.heated);
  return out;
}
