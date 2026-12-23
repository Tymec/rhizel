import {
  AREA_MESSAGES,
  CAMERA_MESSAGES,
  type CareKind,
  EQUIPMENT_KINDS,
  EQUIPMENT_MESSAGES,
  type EquipmentDeleteCounts,
  type EquipmentInput,
  type EquipmentKind,
  type EquipmentPatch,
  type EquipmentPower,
  type EquipmentStatus,
  type EquipmentUpkeep,
  type EquipmentView,
  type ScopeTarget,
  type ServeTarget,
  todayIn,
} from "@rhizel/shared";
import { and, count, desc, eq, inArray, isNull, ne, or } from "drizzle-orm";
import { changes, record } from "../activity/record.js";
import { aliasPatch, assertAliases } from "../aliases.js";
import { settleHeatTasks } from "../care/heatTasks.js";
import { order, ruleView, scopeCareAll } from "../care/rules.js";
import { clockNow } from "../clock.js";
import { defaultTimezone } from "../config.js";
import { dropLinkedLine } from "../costs/purchases.js";
import type { Db, Executor, Tx } from "../db/client.js";
import {
  area,
  camera,
  careRule,
  equipment,
  equipmentServes,
  location,
  maintenance,
  photo,
  placement,
  plant,
  productUse,
  rack,
  site,
  system,
  task,
  vessel,
} from "../db/schema.js";
import { countEnvReadingsMany, deleteEnvReadingsFor } from "../env/readings.js";
import { HttpError, NotFoundError } from "../errors.js";
import { deleteOwnedPhotos, removePhotoFiles } from "../photos/store.js";
import { timezoneFor } from "../settings/service.js";
import { cameraInfosOf, deleteStillsOf, forgetCamera, stillCountOf } from "./cameraHooks.js";
import { type GearState, hhmm, usedWatts } from "./energy.js";
import { runsToKeep } from "./heatRecord.js";
import { plugsOf, probesOf, wattsReadingsOn } from "./plugHooks.js";
import {
  areaMembers,
  besideOf,
  convertAreaPicks,
  dropRedundantPlants,
  type Serve as Reached,
  reachingOf,
  reachViews,
  serveKey,
  syncPeriods,
  validBeside,
  writeBeside,
} from "./reach.js";
import { NO_STATE, resolveState } from "./state.js";

type EquipmentRow = typeof equipment.$inferSelect;
/** A stored pick: a system, vessel, plant or area. */
type Serve = { type: ScopeTarget; id: string };

/** The stored gear state of a row, times as HH:MM. */
const stateOf = (r: EquipmentRow): GearState => ({
  level: r.level,
  levelMax: r.levelMax,
  onAt: hhmm(r.onAt),
  offAt: hhmm(r.offAt),
  setpointC: r.setpointC,
  measuredWatts: r.measuredWatts,
  measuredLevel: r.measuredLevel,
});

const target = (row: { id: string; name: string }) => ({ target: { type: "equipment", id: row.id, label: row.name } });
const bad = (message: string) => new HttpError(400, "invalid_input", message);

/**
 * Upkeep for equipment rows in a fixed number of queries: rules, the newest log per item, open tasks, and (only when
 * some active item has a rule) the care engine's due days. Items with no rule and no log have none.
 */
async function upkeepOf(tx: Executor, rows: EquipmentRow[]): Promise<Map<string, EquipmentUpkeep>> {
  const ids = rows.map((r) => r.id);
  const rules = await tx
    .select()
    .from(careRule)
    .where(and(eq(careRule.scopeType, "equipment"), inArray(careRule.scopeId, ids)));
  const lasts = await tx
    .selectDistinctOn([maintenance.scopeId], {
      scopeId: maintenance.scopeId,
      kind: maintenance.kind,
      time: maintenance.time,
    })
    .from(maintenance)
    .where(and(eq(maintenance.scopeType, "equipment"), inArray(maintenance.scopeId, ids)))
    .orderBy(maintenance.scopeId, desc(maintenance.time));
  const out = new Map<string, EquipmentUpkeep>();
  const lastOf = new Map(lasts.map((l) => [l.scopeId, { kind: l.kind as CareKind, at: l.time.toISOString() }]));
  const active = new Set(rows.filter((r) => r.status === "active").map((r) => r.id));
  const due = new Map<string, string>();
  const soonest = (id: string, day: string | null) => {
    if (day && active.has(id) && (!due.get(id) || day < due.get(id)!)) due.set(id, day);
  };
  if (active.size > 0) {
    const open = await tx
      .select({ scopeId: task.scopeId, due: task.due, snoozedUntil: task.snoozedUntil })
      .from(task)
      .where(
        and(
          eq(task.scopeType, "equipment"),
          inArray(task.scopeId, [...active]),
          inArray(task.state, ["open", "snoozed"]),
        ),
      );
    for (const o of open) soonest(o.scopeId, o.snoozedUntil && o.snoozedUntil > o.due ? o.snoozedUntil : o.due);
    if (rules.some((r) => active.has(r.scopeId) && r.enabled && r.everyDays !== null)) {
      const tz = await timezoneFor(tx, { timezone: defaultTimezone() });
      const care = await scopeCareAll(
        tx,
        [...active].map((id) => ({ type: "equipment" as const, id })),
        tz,
        todayIn(tz),
      );
      for (const id of active) for (const k of care.get(`equipment:${id}`)?.kinds ?? []) soonest(id, k.due);
    }
  }
  for (const id of ids) {
    const mine = rules.filter((r) => r.scopeId === id);
    const last = lastOf.get(id) ?? null;
    if (mine.length === 0 && !last) continue;
    out.set(id, {
      rules: mine.sort((a, b) => order(a.kind) - order(b.kind)).map(ruleView),
      next_due: due.get(id) ?? null,
      last,
    });
  }
  return out;
}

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
  const probes = await probesOf(
    tx,
    rows.filter((r) => r.kind === "heater").map((r) => r.id),
    clockNow(),
  );
  const readingCounts = await countEnvReadingsMany(
    tx,
    "equipment",
    rows.map((r) => r.id),
  );
  const upkeep = await upkeepOf(tx, rows);
  const plugs = await plugsOf(
    tx,
    rows.map((r) => r.id),
    clockNow(),
  );
  const cameras = await cameraInfosOf(
    tx,
    rows.filter((r) => r.kind === "camera").map((r) => r.id),
  );
  const thumbs = await tx
    .selectDistinctOn([photo.ownerId], { ownerId: photo.ownerId, id: photo.id })
    .from(photo)
    .where(
      and(
        eq(photo.ownerType, "equipment"),
        inArray(
          photo.ownerId,
          rows.map((r) => r.id),
        ),
      ),
    )
    .orderBy(photo.ownerId, desc(photo.takenAt));
  const thumbOf = new Map(thumbs.map((p) => [p.ownerId, `/api/photos/${p.id}/thumb`]));
  const names = new Map<string, string>();
  const tables = { system, vessel, plant, area } as const;
  const [reach] = await Promise.all([
    reachViews(tx, rows),
    ...(Object.keys(tables) as ScopeTarget[]).map(async (type) => {
      const ids = [...new Set(serves.filter((s) => s.targetType === type).map((s) => s.targetId))];
      if (ids.length === 0) return;
      const t = tables[type];
      for (const r of await tx.select({ id: t.id, name: t.name }).from(t).where(inArray(t.id, ids))) {
        names.set(`${type}:${r.id}`, r.name);
      }
    }),
  ]);
  return rows.map((r) => ({
    id: r.id,
    location_id: r.locationId,
    rack_id: r.rackId,
    rack_name: r.rackId ? (rackName.get(r.rackId) ?? null) : null,
    kind: r.kind as EquipmentKind,
    name: r.name,
    aliases: r.aliases,
    power: r.power as EquipmentPower,
    watts: r.watts,
    hours_per_day: r.hoursPerDay,
    in_use_since: r.inUseSince,
    notes: r.notes,
    status: r.status as EquipmentStatus,
    retired_at: r.retiredAt?.toISOString() ?? null,
    whole_room: r.wholeRoom,
    serves: serves
      .filter((s) => s.equipmentId === r.id)
      .map((s) => ({
        type: s.targetType as ScopeTarget,
        id: s.targetId,
        name: names.get(`${s.targetType}:${s.targetId}`) ?? "",
      }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    beside: reach.get(r.id)?.beside ?? [],
    reaches: reach.get(r.id)!.reaches,
    level: r.level,
    level_max: r.levelMax,
    on_at: hhmm(r.onAt),
    off_at: hhmm(r.offAt),
    setpoint_c: r.setpointC,
    measured_watts: r.measuredWatts,
    measured_level: r.measuredLevel,
    used_watts: usedWatts(r),
    latest_probe: probes.get(r.id) ?? null,
    plug: plugs.get(r.id) ?? null,
    reading_count: readingCounts.get(r.id) ?? 0,
    upkeep: upkeep.get(r.id) ?? null,
    photo_thumb: thumbOf.get(r.id) ?? null,
    camera: cameras.get(r.id) ?? null,
  }));
}

const one = async (tx: Executor, row: EquipmentRow) => (await equipmentViews(tx, [row]))[0]!;

/** One equipment's view (404 when unknown). */
export async function getEquipment(db: Executor, id: string): Promise<EquipmentView> {
  const [row] = await db.select().from(equipment).where(eq(equipment.id, id));
  if (!row) throw new NotFoundError(EQUIPMENT_MESSAGES.noEquipment);
  return one(db, row);
}

const kindRank = (k: string) => EQUIPMENT_KINDS.indexOf(k as EquipmentKind);

/**
 * Active first, then kind order, then name A to Z. Retired ones only on request. A target filter returns what reaches
 * the target now (picked, through its area, its system or vessel for a plant, or the whole room): never retired ones.
 */
export async function listEquipment(
  db: Db,
  q: { location_id?: string; target_type?: ServeTarget; target_id?: string; include_retired?: boolean },
): Promise<EquipmentView[]> {
  const where = [];
  if (q.location_id) where.push(eq(equipment.locationId, q.location_id));
  if (q.target_type && q.target_id) {
    // An unknown target lists nothing, as before.
    const affects = await reachingOf(db, { type: q.target_type, id: q.target_id }).catch((err) => {
      if (err instanceof NotFoundError) return [];
      throw err;
    });
    const reaching = affects.map((a) => a.equipment.id);
    if (reaching.length === 0) return [];
    where.push(inArray(equipment.id, reaching));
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

/**
 * Shared-locks the areas (in id order, before anything else of theirs): deleting an area converts its picks, so it
 * must wait for the save that holds this lock. Gives each found area's room.
 */
async function lockAreas(tx: Executor, ids: string[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const rows = await tx
    .select({ id: area.id, room: area.locationId })
    .from(area)
    .where(inArray(area.id, ids))
    .orderBy(area.id)
    .for("share");
  return new Map(rows.map((r) => [r.id, r.room]));
}

/** Every target must exist, be live and sit in the room (a plant's room is its open placement's). */
async function assertServes(tx: Executor, serves: Serve[], roomId: string) {
  const ids = (type: ServeTarget) => serves.filter((s) => s.type === type).map((s) => s.id);
  const systems = ids("system");
  const vessels = ids("vessel");
  const plants = ids("plant");
  const areas = serves.filter((s) => s.type === "area").map((s) => s.id);
  const found = <T extends { id: string }>(rows: T[], wanted: string[]) => {
    const byId = new Map(rows.map((r) => [r.id, r]));
    return wanted.map((id) => {
      const r = byId.get(id);
      if (!r) throw bad(EQUIPMENT_MESSAGES.serveGone);
      return r;
    });
  };
  if (areas.length) {
    const byId = await lockAreas(tx, areas);
    for (const id of areas) {
      if (!byId.has(id)) throw bad(AREA_MESSAGES.unknownArea);
      if (byId.get(id) !== roomId) throw bad(AREA_MESSAGES.areaPickElsewhere);
    }
  }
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
  const ids = (type: ScopeTarget) => serves.filter((s) => s.type === type).map((s) => s.id);
  const [systems, vessels, plants, areas] = [ids("system"), ids("vessel"), ids("plant"), ids("area")];
  if (areas.length)
    for (const r of await tx.select({ id: area.id, room: area.locationId }).from(area).where(inArray(area.id, areas)))
      out.set(`area:${r.id}`, r.room);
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

/**
 * A system, vessel or plant moved rooms: equipment left in another room stops serving it. A system or vessel takes the
 * plants placed in it along, so their picks by equipment left behind go too (a pick never crosses rooms). Returns the
 * equipment that lost a pick, so a move can be undone.
 */
export async function pruneServesOf(
  tx: Executor,
  type: "system" | "vessel" | "plant",
  ids: string[],
  roomId: string,
): Promise<string[]> {
  if (ids.length === 0) return [];
  const elsewhere = tx.select({ id: equipment.id }).from(equipment).where(ne(equipment.locationId, roomId));
  const drop = async (t: ServeTarget, targets: string[]) =>
    targets.length === 0
      ? []
      : tx
          .delete(equipmentServes)
          .where(
            and(
              eq(equipmentServes.targetType, t),
              inArray(equipmentServes.targetId, targets),
              inArray(equipmentServes.equipmentId, elsewhere),
            ),
          )
          .returning({ id: equipmentServes.equipmentId });
  const inside =
    type === "plant"
      ? []
      : type === "system"
        ? await tx
            .select({ id: placement.plantId })
            .from(placement)
            .innerJoin(site, eq(site.id, placement.siteId))
            .where(and(isNull(placement.validTo), inArray(site.systemId, ids)))
        : await tx
            .select({ id: placement.plantId })
            .from(placement)
            .where(and(isNull(placement.validTo), inArray(placement.vesselId, ids)));
  const dropped = [
    ...(await drop(type, ids)),
    ...(await drop(
      "plant",
      inside.map((p) => p.id),
    )),
  ];
  const lost = [...new Set(dropped.map((d) => d.id))];
  await syncPeriods(tx, lost);
  return lost;
}

/**
 * A rack moved rooms: its equipment moves with it and stops serving what isn't in the new room. Call it after the
 * rack's systems have moved, so serves of those stay. Its area picks become picks of what those areas held before the
 * move (`members`, read before the systems moved) that came along to the new room.
 */
export async function moveRackEquipment(
  tx: Executor,
  rackId: string,
  roomId: string,
  members: Map<string, Reached[]> = new Map(),
) {
  const moved = await tx
    .update(equipment)
    .set({ locationId: roomId })
    .where(eq(equipment.rackId, rackId))
    .returning({ id: equipment.id });
  if (moved.length === 0) return;
  await convertAreaPicks(
    tx,
    moved.map((m) => m.id),
    members,
  );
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

const dedupe = (serves: Serve[]) => [...new Map(serves.map((s) => [`${s.type}:${s.id}`, s])).values()];

async function writeServes(tx: Executor, equipmentId: string, serves: Serve[]) {
  await tx.delete(equipmentServes).where(eq(equipmentServes.equipmentId, equipmentId));
  if (serves.length) {
    await tx.insert(equipmentServes).values(serves.map((s) => ({ equipmentId, targetType: s.type, targetId: s.id })));
  }
}

/**
 * Saves a device's beside tags after its scope is written: the given set (lights only, each reached now), else the
 * stored set minus tags it no longer reaches. A device that isn't a light keeps none. True when the set changed.
 */
async function saveBeside(tx: Executor, row: EquipmentRow, given: Reached[] | undefined): Promise<boolean> {
  const stored = (await besideOf(tx, [row.id])).get(row.id) ?? [];
  if (row.kind !== "light") {
    if (given?.length) throw bad(AREA_MESSAGES.besideNotLight);
    if (stored.length) await writeBeside(tx, row.id, []);
    return stored.length > 0;
  }
  const wanted = given ? (dedupe(given) as Reached[]) : stored;
  const valid = (await validBeside(tx, [row], new Map([[row.id, wanted]]))).get(row.id) ?? [];
  if (given && valid.length !== wanted.length) throw bad(AREA_MESSAGES.besideNotReached);
  const same = valid.length === stored.length && valid.every((v) => stored.some((s) => serveKey(s) === serveKey(v)));
  if (!same) await writeBeside(tx, row.id, valid);
  return !same;
}

/**
 * A tool (a pen, a meter) draws no power and reaches nothing: it only has upkeep, a photo and uses. A refusal is
 * plain 400, never a silent clear.
 */
function assertTool(
  power: EquipmentPower,
  reach: { wholeRoom?: boolean; serves?: unknown[]; beside?: unknown[] },
  input: EquipmentPatch,
) {
  if (power !== "none" || input.measured_watts != null) throw bad(EQUIPMENT_MESSAGES.toolPower);
  if (reach.wholeRoom || reach.serves?.length || reach.beside?.length) throw bad(EQUIPMENT_MESSAGES.toolReach);
}

/** In a transaction of its own, or as part of the caller's. */
export async function createEquipment(db: Db | Tx, input: EquipmentInput, today: string): Promise<EquipmentView> {
  return db.transaction(async (tx) => {
    const [room] = await tx
      .select({ id: location.id })
      .from(location)
      .where(eq(location.id, input.location_id))
      .for("share");
    if (!room) throw bad(EQUIPMENT_MESSAGES.unknownRoom);
    if (input.rack_id) await assertRack(tx, input.rack_id, input.location_id);
    if (input.whole_room && input.serves?.length) throw bad(AREA_MESSAGES.wholeRoomWithPicks);
    const picked = input.whole_room ? [] : dedupe(input.serves ?? []);
    await assertServes(tx, picked, input.location_id);
    const serves = await dropRedundantPlants(tx, picked);
    const tool = input.kind === "tool";
    const power = input.power ?? (tool ? "none" : "fixed");
    // New equipment has no device reading on it yet.
    if (power === "metered") throw bad(EQUIPMENT_MESSAGES.meteredNeedsPlug);
    if (tool) assertTool(power, { wholeRoom: input.whole_room, serves: input.serves, beside: input.beside }, input);
    const { state, hours } = resolveState(NO_STATE, null, input.kind, input, null);
    const [row] = await tx
      .insert(equipment)
      .values({
        locationId: input.location_id,
        rackId: input.rack_id ?? null,
        kind: input.kind,
        name: input.name,
        aliases: assertAliases(input.name, input.aliases),
        power,
        watts: power === "none" ? null : (input.watts ?? null),
        hoursPerDay: power === "none" ? null : (hours ?? input.hours_per_day ?? null),
        ...state,
        inUseSince: input.in_use_since ?? today,
        notes: input.notes || null,
        wholeRoom: input.whole_room ?? false,
      })
      .returning();
    await writeServes(tx, row!.id, serves);
    await saveBeside(tx, row!, input.beside);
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

    // Every area of the new picks is locked before the stored picks are read, the ones it already had too, so a
    // concurrent area delete can't convert them under this save and leave a pick of an area that's gone.
    const sentAreas = (input.serves ?? []).filter((s) => s.type === "area").map((s) => s.id);
    if (!input.whole_room && sentAreas.length) {
      const found = await lockAreas(tx, sentAreas);
      if (sentAreas.some((a) => !found.has(a))) throw bad(AREA_MESSAGES.unknownArea);
    }
    const prev = (await tx.select().from(equipmentServes).where(eq(equipmentServes.equipmentId, id))).map(
      (s): Serve => ({ type: s.targetType as ScopeTarget, id: s.targetId }),
    );
    const had = new Set(prev.map(serveKey));
    // Whole room and picks don't mix: whole room clears the picks, picks sent without the flag turn it off.
    if (input.whole_room && input.serves?.length) throw bad(AREA_MESSAGES.wholeRoomWithPicks);
    const wholeRoom = input.whole_room ?? (input.serves?.length ? false : old.wholeRoom);
    let next = wholeRoom ? [] : input.serves ? dedupe(input.serves) : prev;
    await assertServes(
      tx,
      next.filter((s) => !had.has(serveKey(s))),
      roomId,
    );
    if (input.serves && !wholeRoom) next = await dropRedundantPlants(tx, next);
    if (moved) {
      // An area of the old room can't stay: it becomes picks of what it holds, which then drop as they're in the
      // old room too (design: "An area scope that can't stay").
      const areaRooms = await roomsOf(
        tx,
        next.filter((s) => s.type === "area"),
      );
      const leaving = next.filter((s) => s.type === "area" && areaRooms.get(serveKey(s)) !== roomId).map((s) => s.id);
      const members = await areaMembers(tx, leaving);
      next = dedupe([
        ...next.filter((s) => !(s.type === "area" && leaving.includes(s.id))),
        ...leaving.flatMap((a) => members.get(a) ?? []),
      ]);
      const rooms = await roomsOf(tx, next);
      next = next.filter((s) => rooms.get(serveKey(s)) === roomId);
    }

    const power = (input.power ?? old.power) as EquipmentPower;
    // Switching to counted by its plug needs a watts reading on it (staying metered after the reading went is kept:
    // Costs then lists it as not counted).
    if (power === "metered" && old.power !== "metered" && !(await wattsReadingsOn(tx, [id])).has(id))
      throw bad(EQUIPMENT_MESSAGES.meteredNeedsPlug);
    if (input.kind === "tool" || (input.kind === undefined && old.kind === "tool"))
      assertTool(power, { wholeRoom, serves: next, beside: input.beside }, input);
    // Watts and hours sent while power is none are dropped, not refused: the edit form sends every field.
    const none = power === "none";
    const kind = input.kind ?? (old.kind as EquipmentKind);
    // Its address and login would stay behind on something that is no camera.
    if (old.kind === "camera" && kind !== "camera") {
      const [connected] = await tx.select({ id: camera.equipmentId }).from(camera).where(eq(camera.equipmentId, id));
      if (connected) throw bad(CAMERA_MESSAGES.kindFixed);
    }
    const { state, hours } = resolveState(stateOf(old), old.kind as EquipmentKind, kind, input, old.watts);
    const before = {
      location_id: old.locationId,
      rack_id: old.rackId,
      kind: old.kind,
      name: old.name,
      aliases: old.aliases,
      power: old.power,
      watts: old.watts,
      hours_per_day: old.hoursPerDay,
      in_use_since: old.inUseSince,
      notes: old.notes,
      whole_room: old.wholeRoom,
      level: old.level,
      schedule: old.onAt && old.offAt ? `${hhmm(old.onAt)}-${hhmm(old.offAt)}` : null,
      setpoint_c: old.setpointC,
      measured_watts: old.measuredWatts,
    };
    const after = {
      location_id: roomId,
      rack_id: rackId,
      kind: input.kind ?? old.kind,
      name: input.name ?? old.name,
      aliases: aliasPatch(old.aliases, input.aliases, input.name ?? old.name),
      power,
      watts: none ? null : input.watts !== undefined ? input.watts : old.watts,
      hours_per_day: none
        ? null
        : hours !== null
          ? hours
          : input.hours_per_day !== undefined
            ? input.hours_per_day
            : old.hoursPerDay,
      in_use_since: input.in_use_since ?? old.inUseSince,
      notes: input.notes !== undefined ? input.notes || null : old.notes,
      whole_room: wholeRoom,
      level: state.level,
      schedule: state.onAt && state.offAt ? `${state.onAt}-${state.offAt}` : null,
      setpoint_c: state.setpointC,
      measured_watts: state.measuredWatts,
    };
    const [row] = await tx
      .update(equipment)
      .set({
        locationId: after.location_id,
        rackId: after.rack_id,
        kind: after.kind,
        name: after.name,
        aliases: after.aliases,
        power: after.power,
        watts: after.watts,
        hoursPerDay: after.hours_per_day,
        inUseSince: after.in_use_since,
        notes: after.notes,
        wholeRoom: after.whole_room,
        ...state,
      })
      .where(eq(equipment.id, id))
      .returning();
    const diff = changes(before, after, Object.keys(after) as (keyof typeof after)[]);
    const servesChanged = [...had].sort().join() !== next.map(serveKey).sort().join();
    if (servesChanged) await writeServes(tx, id, next);
    const besideChanged = await saveBeside(tx, row!, input.beside);
    await syncPeriods(tx, [id]);
    if (diff || servesChanged || besideChanged) {
      await record(tx, {
        action: "equipment.update",
        ...target(row!),
        placeId: row!.locationId,
        data: {
          changes: { ...diff, ...(servesChanged && { serves: true }), ...(besideChanged && { beside: true }) },
          ...(moveNames && { moved: moveNames }),
        },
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
      .set({ status: retired ? "retired" : "active", retiredAt: retired ? clockNow() : null })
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

export async function retireEquipment(db: Db, id: string): Promise<EquipmentView> {
  const view = await setRetired(db, id, true);
  forgetCamera(id);
  return view;
}
export const restoreEquipment = (db: Db, id: string) => setRetired(db, id, false);

/** What deleting this equipment takes with it: one place for the app's confirm and the assistant's question. */
export async function deleteCountsOf(db: Executor, id: string): Promise<EquipmentDeleteCounts> {
  const scoped = { type: "equipment", id };
  const [rules] = await db
    .select({ n: count() })
    .from(careRule)
    .where(and(eq(careRule.scopeType, scoped.type), eq(careRule.scopeId, id)));
  const [open] = await db
    .select({ n: count() })
    .from(task)
    .where(
      and(eq(task.scopeType, scoped.type), eq(task.scopeId, id), or(eq(task.state, "open"), eq(task.state, "snoozed"))),
    );
  const [logs] = await db
    .select({ n: count() })
    .from(maintenance)
    .where(and(eq(maintenance.scopeType, scoped.type), eq(maintenance.scopeId, id)));
  const readings = (await countEnvReadingsMany(db, "equipment", [id])).get(id) ?? 0;
  const [photos] = await db
    .select({ n: count() })
    .from(photo)
    .where(and(eq(photo.ownerType, "equipment"), eq(photo.ownerId, id)));
  return {
    rules: rules?.n ?? 0,
    open_tasks: open?.n ?? 0,
    logs: logs?.n ?? 0,
    readings,
    photos: photos?.n ?? 0,
    stills: await stillCountOf(db, id),
  };
}

export async function deleteEquipment(db: Db, photoDir: string, id: string): Promise<{ deleted: true }> {
  const files = await db.transaction(async (tx) => {
    const row = await lockEquipment(tx, id);
    const own = and(eq(maintenance.scopeType, "equipment"), eq(maintenance.scopeId, id));
    // Its periods go with it: the seed batches it warmed keep their heat record from this entry.
    const heat = row.kind === "heater" ? await runsToKeep(tx, row) : [];
    // Only a camera's connection and timelapse have a foreign key to it (cascade); the rest goes here, in this
    // transaction. The timelapse's rows go here too, for their files.
    // Uses on its care log go with the log (cascade); the ones recorded on their own are removed beside them.
    await tx.delete(task).where(and(eq(task.scopeType, "equipment"), eq(task.scopeId, id)));
    await tx.delete(careRule).where(and(eq(careRule.scopeType, "equipment"), eq(careRule.scopeId, id)));
    await tx.delete(maintenance).where(own);
    await tx.delete(productUse).where(and(eq(productUse.targetType, "equipment"), eq(productUse.targetId, id)));
    const photoFiles = await deleteOwnedPhotos(tx, "equipment", [id]);
    const stillFiles = await deleteStillsOf(tx, id);
    const files = await dropLinkedLine(tx, { type: "equipment", id });
    await deleteEnvReadingsFor(tx, "equipment", [id]);
    await tx.delete(equipment).where(eq(equipment.id, id));
    await record(tx, {
      action: "equipment.delete",
      ...target(row),
      placeId: row.locationId,
      ...(heat.length && { data: { heat } }),
    });
    await settleHeatTasks(tx);
    return [...files, ...photoFiles, ...stillFiles];
  });
  await removePhotoFiles(photoDir, files);
  forgetCamera(id);
  return { deleted: true };
}
