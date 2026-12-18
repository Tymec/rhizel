import {
  ENV_MESSAGES,
  ENV_RANGES,
  type EnvMetric,
  type EnvReadingInput,
  type EnvReadingQuery,
  type EnvReadingView,
  type EnvTarget,
  type LampState,
} from "@rhizel/shared";
import { and, desc, eq, gte, inArray, lt, lte, or, sql } from "drizzle-orm";
import { placeOf, record } from "../activity/record.js";
import { clockNow } from "../clock.js";
import type { Db, Executor } from "../db/client.js";
import { area, envReading, equipment, equipmentServes, plant, seedBatch, system, vessel } from "../db/schema.js";
import { HttpError, NotFoundError } from "../errors.js";
import { hhmm } from "../gear/energy.js";
import { affectsOf } from "../gear/reach.js";
import { countHooked, removeHooked } from "./targetHooks.js";

const bad = (message: string) => new HttpError(400, "invalid_input", message);
/** A reading may be a little ahead of the server's clock (a phone's), not further. */
const SKEW_MS = 5 * 60 * 1000;

type Ref = { type: EnvTarget; id: string };
type Resolved = Ref & { name: string; room: string | null };

/** The thing a reading is about (a batch is its vessel); throws when it's gone. Retired and ended things still count. */
async function resolve(tx: Executor, type: EnvTarget | "batch", id: string): Promise<Resolved> {
  const gone = new NotFoundError(ENV_MESSAGES.noTarget);
  if (type === "batch") {
    const [b] = await tx.select({ v: seedBatch.vesselId }).from(seedBatch).where(eq(seedBatch.id, id));
    if (!b) throw gone;
    return resolve(tx, "vessel", b.v);
  }
  if (type === "area") {
    const [r] = await tx.select({ name: area.name, room: area.locationId }).from(area).where(eq(area.id, id));
    if (!r) throw gone;
    return { type, id, name: r.name, room: r.room };
  }
  if (type === "system") {
    const [r] = await tx.select({ name: system.name, room: system.locationId }).from(system).where(eq(system.id, id));
    if (!r) throw gone;
    return { type, id, name: r.name, room: r.room };
  }
  if (type === "vessel") {
    const [r] = await tx.select({ name: vessel.name, room: vessel.locationId }).from(vessel).where(eq(vessel.id, id));
    if (!r) throw gone;
    return { type, id, name: r.name, room: r.room };
  }
  if (type === "equipment") {
    const [r] = await tx
      .select({ name: equipment.name, room: equipment.locationId })
      .from(equipment)
      .where(eq(equipment.id, id));
    if (!r) throw gone;
    return { type, id, name: r.name, room: r.room };
  }
  const [p] = await tx.select({ name: plant.name }).from(plant).where(eq(plant.id, id));
  if (!p) throw gone;
  return { type, id, name: p.name, room: await placeOf(tx, { type: "plant", id }) };
}

const lampOf = (r: typeof equipment.$inferSelect): LampState => ({
  equipment_id: r.id,
  name: r.name,
  level: r.level,
  level_max: r.levelMax,
  on_at: hhmm(r.onAt),
  off_at: hhmm(r.offAt),
});

/**
 * The active lights reaching a thing now, with their state: a pick on it or what holds it, its area, or the whole
 * room (an area's: picks of the area or whole-room lights of its room). One batched query for the lamp rows.
 */
export async function snapshotLights(tx: Executor, t: Ref, room: string | null): Promise<LampState[]> {
  let ids: string[] = [];
  if (t.type === "area") {
    if (!room) return [];
    const picked = await tx
      .select({ id: equipmentServes.equipmentId })
      .from(equipmentServes)
      .where(and(eq(equipmentServes.targetType, "area"), eq(equipmentServes.targetId, t.id)));
    const whole = await tx
      .select({ id: equipment.id })
      .from(equipment)
      .where(and(eq(equipment.locationId, room), eq(equipment.wholeRoom, true)));
    ids = [...picked, ...whole].map((r) => r.id);
  } else if (t.type === "plant" || t.type === "system" || t.type === "vessel") {
    const reach = await affectsOf(tx, { type: t.type, id: t.id }).catch((e) => {
      if (e instanceof NotFoundError) return [];
      throw e;
    });
    ids = reach.filter((a) => a.equipment.kind === "light").map((a) => a.equipment.id);
  }
  if (ids.length === 0) return [];
  const rows = await tx
    .select()
    .from(equipment)
    .where(and(inArray(equipment.id, [...new Set(ids)]), eq(equipment.kind, "light"), eq(equipment.status, "active")));
  return rows.map(lampOf).sort((a, b) => a.name.localeCompare(b.name) || a.equipment_id.localeCompare(b.equipment_id));
}

const view = (r: typeof envReading.$inferSelect): EnvReadingView => ({
  id: r.id,
  target_type: r.targetType as EnvTarget,
  target_id: r.targetId,
  metric: r.metric as EnvMetric,
  value: r.value,
  time: r.time.toISOString(),
  note: r.note,
  lights: ((r.data as { lights?: LampState[] }).lights ?? []) as LampState[],
});

export async function createEnvReading(
  db: Executor,
  input: EnvReadingInput,
  now = clockNow(),
): Promise<EnvReadingView> {
  const { metric } = input;
  const type = input.target_type;
  const pairs = metric === "lux" ? type !== "equipment" : type === "equipment";
  if (!pairs) throw bad(ENV_MESSAGES.pairing(metric));
  const [lo, hi] = ENV_RANGES[metric];
  if (input.value < lo || input.value > hi) throw bad(ENV_MESSAGES.outOfRange(metric));
  const time = input.time ? new Date(input.time) : now;
  if (time.getTime() > now.getTime() + SKEW_MS) throw bad(ENV_MESSAGES.future);
  return db.transaction(async (tx) => {
    const t = await resolve(tx, type, input.target_id);
    const lights = metric === "lux" ? await snapshotLights(tx, t, t.room) : [];
    const [row] = await tx
      .insert(envReading)
      .values({
        targetType: t.type,
        targetId: t.id,
        metric,
        value: input.value,
        time,
        note: input.note || null,
        data: metric === "lux" ? { lights } : {},
      })
      .returning();
    await record(tx, {
      action: "env_reading.create",
      target: { type: t.type, id: t.id, label: t.name },
      entry: { type: "env_reading", id: row!.id },
      placeId: t.room,
      data: { metric, value: input.value },
    });
    return view(row!);
  });
}

export async function listEnvReadings(db: Executor, q: EnvReadingQuery): Promise<EnvReadingView[]> {
  const rows = await db
    .select()
    .from(envReading)
    .where(
      and(
        eq(envReading.targetType, q.target_type),
        eq(envReading.targetId, q.target_id),
        eq(envReading.metric, q.metric),
        q.from ? gte(envReading.time, new Date(q.from)) : undefined,
        q.to ? lte(envReading.time, new Date(q.to)) : undefined,
        q.before ? lt(envReading.time, new Date(q.before)) : undefined,
      ),
    )
    .orderBy(desc(envReading.time), desc(envReading.id))
    .limit(q.limit ?? 50);
  return rows.map(view);
}

/** A reading with its target's name (null when the reading doesn't exist), for the delete question. */
export async function describeEnvReading(
  db: Executor,
  id: string,
): Promise<{ metric: EnvMetric; value: number; time: Date; name: string } | null> {
  const [row] = await db.select().from(envReading).where(eq(envReading.id, id));
  if (!row) return null;
  const t = await resolve(db, row.targetType as EnvTarget, row.targetId).catch(() => null);
  return { metric: row.metric as EnvMetric, value: row.value, time: row.time, name: t?.name ?? "" };
}

export async function deleteEnvReading(db: Db, id: string): Promise<void> {
  await db.transaction(async (tx) => {
    const [row] = await tx.select().from(envReading).where(eq(envReading.id, id)).for("update");
    if (!row) throw new NotFoundError(ENV_MESSAGES.noReading);
    const t = await resolve(tx, row.targetType as EnvTarget, row.targetId).catch(() => null);
    await tx.delete(envReading).where(eq(envReading.id, id));
    await record(tx, {
      action: "env_reading.delete",
      target: { type: row.targetType, id: row.targetId, label: t?.name ?? "" },
      entry: { type: "env_reading", id },
      placeId: t?.room ?? null,
      data: { metric: row.metric, value: row.value },
    });
  });
}

/** The newest hand reading. MQ adds bound samples here later; hand rows stay. */
export async function latestEnv(
  db: Executor,
  t: Ref,
  metric: EnvMetric,
): Promise<{ value: number; time: string } | null> {
  const [r] = await db
    .select({ value: envReading.value, time: envReading.time })
    .from(envReading)
    .where(and(eq(envReading.targetType, t.type), eq(envReading.targetId, t.id), eq(envReading.metric, metric)))
    .orderBy(desc(envReading.time), desc(envReading.id))
    .limit(1);
  return r ? { value: r.value, time: r.time.toISOString() } : null;
}

/** The newest hand reading of each target of one type, in one query. */
export async function latestEnvMany(
  db: Executor,
  type: EnvTarget,
  ids: string[],
  metric: EnvMetric,
): Promise<Map<string, { value: number; time: string }>> {
  if (ids.length === 0) return new Map();
  const rows = await db
    .selectDistinctOn([envReading.targetId], {
      id: envReading.targetId,
      value: envReading.value,
      time: envReading.time,
    })
    .from(envReading)
    .where(and(eq(envReading.targetType, type), inArray(envReading.targetId, ids), eq(envReading.metric, metric)))
    .orderBy(envReading.targetId, desc(envReading.time), desc(envReading.id));
  return new Map(rows.map((r) => [r.id, { value: r.value, time: r.time.toISOString() }]));
}

/** The newest lux reading of each given target (those that have one), in one query, newest first. */
export async function latestLuxFor(db: Executor, targets: Ref[]): Promise<EnvReadingView[]> {
  if (targets.length === 0) return [];
  const rows = await db
    .selectDistinctOn([envReading.targetType, envReading.targetId])
    .from(envReading)
    .where(
      and(
        eq(envReading.metric, "lux"),
        or(...targets.map((t) => and(eq(envReading.targetType, t.type), eq(envReading.targetId, t.id)))),
      ),
    )
    .orderBy(envReading.targetType, envReading.targetId, desc(envReading.time), desc(envReading.id));
  return rows.map(view).sort((a, b) => b.time.localeCompare(a.time));
}

/** Hand readings over a range, oldest first. */
export async function envSeries(
  db: Executor,
  t: Ref,
  metric: EnvMetric,
  range: { from: Date; to: Date },
): Promise<{ id: string; time: string; value: number }[]> {
  const rows = await db
    .select({ id: envReading.id, time: envReading.time, value: envReading.value })
    .from(envReading)
    .where(
      and(
        eq(envReading.targetType, t.type),
        eq(envReading.targetId, t.id),
        eq(envReading.metric, metric),
        gte(envReading.time, range.from),
        lte(envReading.time, range.to),
      ),
    )
    .orderBy(envReading.time, envReading.id);
  return rows.map((r) => ({ id: r.id, time: r.time.toISOString(), value: r.value }));
}

/** A target is being deleted: its readings (hand and device values) go in the same transaction. */
export async function deleteEnvReadingsFor(tx: Executor, type: EnvTarget, ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  await tx.delete(envReading).where(and(eq(envReading.targetType, type), inArray(envReading.targetId, ids)));
  await removeHooked(tx, type, ids);
}

/** How many readings a target has (hand and device values), for the delete question. */
export async function countEnvReadings(db: Executor, type: EnvTarget, id: string): Promise<number> {
  const [r] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(envReading)
    .where(and(eq(envReading.targetType, type), eq(envReading.targetId, id)));
  return (r?.n ?? 0) + ((await countHooked(db, type, [id])).get(id) ?? 0);
}

/** Readings per target (hand and device values), for many targets (targets with none are absent). */
export async function countEnvReadingsMany(db: Executor, type: EnvTarget, ids: string[]): Promise<Map<string, number>> {
  if (ids.length === 0) return new Map();
  const rows = await db
    .select({ id: envReading.targetId, n: sql<number>`count(*)::int` })
    .from(envReading)
    .where(and(eq(envReading.targetType, type), inArray(envReading.targetId, ids)))
    .groupBy(envReading.targetId);
  const out = new Map(rows.map((r) => [r.id, r.n]));
  for (const [id, n] of await countHooked(db, type, ids)) out.set(id, (out.get(id) ?? 0) + n);
  return out;
}
