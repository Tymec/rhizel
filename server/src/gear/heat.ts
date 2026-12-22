import {
  EQUIPMENT_MESSAGES,
  HEAT_MESSAGES,
  type HeaterWarms,
  type HeatMode,
  type HeatPlace,
  type ScopeTarget,
  type ServeTarget,
  type TrayHeat,
} from "@rhizel/shared";
import { and, asc, count, desc, eq, inArray } from "drizzle-orm";
import type { Db, Executor } from "../db/client.js";
import { equipment, equipmentPeriod, equipmentServes, plant, seedBatch, system, vessel } from "../db/schema.js";
import { ConflictError, HttpError, NotFoundError } from "../errors.js";
import { patchEquipment } from "./equipment.js";
import { areaMembers, type Serve, serveKey } from "./reach.js";

type HeaterRow = typeof equipment.$inferSelect;
export type HeatPick = { type: ScopeTarget; id: string };
/** One heater's picks before and after a move. */
export type HeatChange = { equipment_id: string; before: HeatPick[]; after: HeatPick[] };

const bad = (message: string) => new HttpError(400, "invalid_input", message);

/** The heater, locked: it must be one that can be moved (in use, not warming the whole room). */
async function lockHeater(tx: Executor, id: string): Promise<HeaterRow> {
  const [row] = await tx.select().from(equipment).where(eq(equipment.id, id)).for("update");
  if (!row) throw new NotFoundError(EQUIPMENT_MESSAGES.noEquipment);
  if (row.kind !== "heater") throw bad(HEAT_MESSAGES.notHeater);
  if (row.status !== "active") throw bad(HEAT_MESSAGES.retired);
  if (row.wholeRoom) throw bad(HEAT_MESSAGES.wholeRoom);
  return row;
}

export const picksOf = async (tx: Executor, id: string): Promise<HeatPick[]> =>
  (await tx.select().from(equipmentServes).where(eq(equipmentServes.equipmentId, id))).map((p) => ({
    type: p.targetType as ScopeTarget,
    id: p.targetId,
  }));

/**
 * The picks after a move. A picked area stays while everything in it stays warm; once a part of it leaves, the area
 * becomes picks of the rest.
 */
async function nextPicks(tx: Executor, picks: HeatPick[], mode: HeatMode, places: HeatPlace[]): Promise<HeatPick[]> {
  const members = await areaMembers(
    tx,
    picks.filter((p) => p.type === "area").map((p) => p.id),
  );
  const asked = new Set(places.map(serveKey));
  const inside = (p: HeatPick): Serve[] => (p.type === "area" ? (members.get(p.id) ?? []) : []);
  if (mode === "take_off")
    return picks.flatMap((p): HeatPick[] => {
      if (p.type !== "area") return asked.has(serveKey(p)) ? [] : [p];
      const rest = inside(p).filter((m) => !asked.has(serveKey(m)));
      return rest.length === inside(p).length ? [p] : rest;
    });
  const kept =
    mode === "add"
      ? picks
      : picks.filter(
          (p) => p.type === "area" && inside(p).length > 0 && inside(p).every((m) => asked.has(serveKey(m))),
        );
  const covered = new Set([...kept, ...kept.flatMap(inside)].map(serveKey));
  return [...kept, ...places.filter((p) => !covered.has(serveKey(p)))];
}

/** Moves a heater through the equipment update, so its periods and Activity stay right. */
async function move(tx: Executor, id: string, mode: HeatMode, places: HeatPlace[]): Promise<HeatChange> {
  await lockHeater(tx, id);
  const before = await picksOf(tx, id);
  await patchEquipment(tx as Db, id, { serves: await nextPicks(tx, before, mode, places) });
  return { equipment_id: id, before, after: await picksOf(tx, id) };
}

/** Since when each place has been warmed without a break, by the heater's recorded periods. */
async function sinceOf(tx: Executor, id: string, places: Serve[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const open = new Set(places.map(serveKey));
  const periods = await tx
    .select()
    .from(equipmentPeriod)
    .where(eq(equipmentPeriod.equipmentId, id))
    .orderBy(desc(equipmentPeriod.startsAt), desc(equipmentPeriod.id));
  for (const p of periods) {
    if (open.size === 0) break;
    const has = new Set(p.active ? p.serves.map(serveKey) : []);
    for (const key of [...open])
      if (has.has(key)) out.set(key, p.startsAt.toISOString());
      else open.delete(key);
  }
  return out;
}

/** What each heater (none of them whole-room) warms now: live places in its own room, by name. */
async function warmsOf(tx: Executor, heaters: HeaterRow[]): Promise<HeaterWarms[]> {
  const out: HeaterWarms[] = [];
  for (const h of heaters) {
    const picks = await picksOf(tx, h.id);
    const members = await areaMembers(
      tx,
      picks.filter((p) => p.type === "area").map((p) => p.id),
    );
    const reached = [
      ...new Map(
        [...(picks.filter((p) => p.type !== "area") as Serve[]), ...[...members.values()].flat()].map((s) => [
          serveKey(s),
          s,
        ]),
      ).values(),
    ];
    const ids = (type: ServeTarget) => reached.filter((r) => r.type === type).map((r) => r.id);
    const [vessels, systems, plants, sown, since] = await Promise.all([
      tx
        .select({ id: vessel.id, name: vessel.name })
        .from(vessel)
        .where(
          and(inArray(vessel.id, ids("vessel")), eq(vessel.status, "active"), eq(vessel.locationId, h.locationId)),
        ),
      tx
        .select({ id: system.id, name: system.name, status: system.status })
        .from(system)
        .where(and(inArray(system.id, ids("system")), eq(system.locationId, h.locationId))),
      tx
        .select({ id: plant.id, name: plant.name })
        .from(plant)
        .where(and(inArray(plant.id, ids("plant")), eq(plant.status, "alive"))),
      tx
        .select({ vesselId: seedBatch.vesselId, n: count() })
        .from(seedBatch)
        .where(and(inArray(seedBatch.vesselId, ids("vessel")), eq(seedBatch.status, "active")))
        .groupBy(seedBatch.vesselId),
      sinceOf(tx, h.id, reached),
    ]);
    const batches = new Map(sown.map((s) => [s.vesselId, s.n]));
    const place = (type: ServeTarget) => (r: { id: string; name: string }) => ({
      type,
      id: r.id,
      name: r.name,
      since: since.get(serveKey({ type, id: r.id })) ?? null,
      batches: type === "vessel" ? (batches.get(r.id) ?? 0) : 0,
    });
    out.push({
      equipment_id: h.id,
      name: h.name,
      setpoint_c: h.setpointC,
      places: [
        ...vessels.map(place("vessel")),
        ...systems.filter((s) => s.status !== "retired").map(place("system")),
        ...plants.map(place("plant")),
      ].sort((a, b) => a.name.localeCompare(b.name)),
    });
  }
  return out;
}

const heaterWarms = async (tx: Executor, id: string) => (await warmsOf(tx, [await lockHeater(tx, id)]))[0]!;

/** GET /api/equipment/:id/warms. */
export const getWarms = (db: Db, id: string): Promise<HeaterWarms> => db.transaction((tx) => heaterWarms(tx, id));

/** What some heaters warm now, by name. */
export const warmsOfIds = async (tx: Executor, ids: string[]): Promise<HeaterWarms[]> =>
  warmsOf(tx, await tx.select().from(equipment).where(inArray(equipment.id, ids)).orderBy(asc(equipment.name)));

/** Sets what a heater warms: these places only, these as well, or these no longer. Counts from now. */
export async function moveHeat(
  db: Db,
  id: string,
  mode: HeatMode,
  places: HeatPlace[],
  was?: HeatPlace[],
): Promise<HeaterWarms> {
  return db.transaction(async (tx) => {
    if (was) {
      await lockHeater(tx, id);
      const now = new Set((await heaterWarms(tx, id)).places.map(serveKey));
      const seen = new Set(was.map(serveKey));
      if (now.size !== seen.size || [...now].some((k) => !seen.has(k))) throw new ConflictError(HEAT_MESSAGES.changed);
    }
    await move(tx, id, mode, places);
    return heaterWarms(tx, id);
  });
}

/** The heaters in use in a room, by name. */
const heatersIn = (tx: Executor, roomId: string) =>
  tx
    .select()
    .from(equipment)
    .where(and(eq(equipment.locationId, roomId), eq(equipment.kind, "heater"), eq(equipment.status, "active")))
    .orderBy(asc(equipment.name), asc(equipment.id));

/** GET /api/vessels/:id/heat: the heat from the tray's side. */
export async function trayHeat(tx: Executor, vesselId: string): Promise<TrayHeat> {
  const [v] = await tx.select().from(vessel).where(eq(vessel.id, vesselId));
  if (!v) throw new NotFoundError("No such vessel");
  const all = await heatersIn(tx, v.locationId);
  const heaters = await warmsOf(
    tx,
    all.filter((h) => !h.wholeRoom),
  );
  return {
    vessel_id: vesselId,
    on: heaters.flatMap(({ places, ...h }) => {
      const here = places.find((p) => p.type === "vessel" && p.id === vesselId);
      return here ? [{ ...h, since: here.since }] : [];
    }),
    heaters,
    whole_room: all.filter((h) => h.wholeRoom).map((h) => ({ equipment_id: h.id, name: h.name })),
  };
}

/** Puts a tray on a heater: moved here (it warms nothing else), or this tray as well. Other heaters stay as they are. */
export async function putOnHeat(
  db: Db,
  vesselId: string,
  input: { equipment_id: string; also?: boolean },
): Promise<TrayHeat> {
  return db.transaction(async (tx) => {
    await trayHeat(tx, vesselId);
    await move(tx, input.equipment_id, input.also ? "add" : "only", [{ type: "vessel", id: vesselId }]);
    return trayHeat(tx, vesselId);
  });
}

/** Takes a tray off every heater picked for it; what else they warm stays. Returns the picks before and after. */
export async function takeTrayOff(tx: Executor, vesselId: string): Promise<HeatChange[]> {
  const { on } = await trayHeat(tx, vesselId);
  const out: HeatChange[] = [];
  for (const id of on.map((h) => h.equipment_id).sort())
    out.push(await move(tx, id, "take_off", [{ type: "vessel", id: vesselId }]));
  return out;
}

/** Locks the heaters under a tray before anything else is: a move locks its heater first too, so they can't deadlock. */
export async function lockTrayHeaters(tx: Executor, vesselId: string): Promise<void> {
  const { on } = await trayHeat(tx, vesselId);
  if (!on.length) return;
  await tx
    .select({ id: equipment.id })
    .from(equipment)
    .where(
      inArray(
        equipment.id,
        on.map((h) => h.equipment_id),
      ),
    )
    .orderBy(asc(equipment.id))
    .for("update");
}

/**
 * Undo of takeTrayOff. A heater not touched since gets the picks it had; one moved since keeps its places and warms
 * the tray as well. A heater that can't warm the tray any more (deleted, retired, in another room) is left alone.
 */
export async function putTrayBack(tx: Executor, vesselId: string, changes: HeatChange[]): Promise<void> {
  const [tray] = await tx.select().from(vessel).where(eq(vessel.id, vesselId));
  if (tray?.status !== "active") return;
  const keys = (picks: HeatPick[]) => picks.map(serveKey).sort().join();
  for (const c of changes) {
    const [h] = await tx.select().from(equipment).where(eq(equipment.id, c.equipment_id)).for("update");
    if (h?.kind !== "heater" || h.status !== "active" || h.wholeRoom || h.locationId !== tray.locationId) continue;
    const now = await picksOf(tx, h.id);
    const areas = c.before.filter((p) => p.type === "area" && !c.after.some((a) => serveKey(a) === serveKey(p)));
    const members = await areaMembers(
      tx,
      areas.map((a) => a.id),
    );
    // A picked area it came out of is picked again only while the tray still stands in it.
    const same = areas.every((a) => members.get(a.id)?.some((m) => m.type === "vessel" && m.id === vesselId));
    const serves =
      same && keys(now) === keys(c.after)
        ? c.before
        : await nextPicks(tx, now, "add", [{ type: "vessel", id: vesselId }]);
    await patchEquipment(tx as Db, h.id, { serves });
  }
}

/** DELETE /api/vessels/:id/heat. */
export async function takeOffHeat(db: Db, vesselId: string): Promise<TrayHeat> {
  return db.transaction(async (tx) => {
    await takeTrayOff(tx, vesselId);
    return trayHeat(tx, vesselId);
  });
}
