import {
  type CareKind,
  type CareScope,
  type CareScopeRef,
  equipmentKindError,
  type LatestReadings,
  type MaintenanceEntry,
  type MaintenanceInput,
  PASSIVE_POT_TYPES,
  READING_METRICS,
  RESERVOIR_KINDS,
  type ReadingInput,
  type SystemType,
  type UpkeepScope,
  type UseView,
} from "@rhizel/shared";
import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import { currentActor } from "../activity/context.js";
import { placeOf, record } from "../activity/record.js";
import { clockNow } from "../clock.js";
import type { Executor } from "../db/client.js";
import {
  careRule,
  equipment,
  location,
  maintenance,
  manualReading,
  placement,
  plant,
  site,
  system,
  vessel,
} from "../db/schema.js";
import { invalid, NotFoundError } from "../errors.js";
import { usesData, writeUses } from "../gear/uses.js";
import { removeForMaintenance, startForRepot } from "../plants/recovery.js";
import { emitCareLogged } from "./events.js";

export type ScopeRef = CareScopeRef;

/** Equipment only has upkeep (clean, check, calibrate, custom): refuses any other kind with a plain 400. */
export function assertEquipmentKind(type: UpkeepScope, kind: CareKind): void {
  if (type !== "equipment") return;
  const message = equipmentKindError(kind);
  if (message) throw invalid(message);
}
export type ScopeInfo = ScopeRef & { name: string; room: string; live: boolean; systemType?: SystemType };

/** Name, room and liveness of a care scope; 404 when it doesn't exist. Logging on a non-live scope is allowed (history). */
export async function assertScope(tx: Executor, type: UpkeepScope, id: string): Promise<ScopeInfo> {
  if (type === "system") {
    const [row] = await tx
      .select({ name: system.name, status: system.status, room: location.name, type: system.type })
      .from(system)
      .innerJoin(location, eq(location.id, system.locationId))
      .where(eq(system.id, id));
    if (!row) throw new NotFoundError("No such system");
    return {
      type,
      id,
      name: row.name,
      room: row.room,
      live: row.status !== "retired",
      systemType: row.type as SystemType,
    };
  }
  if (type === "equipment") {
    const [row] = await tx
      .select({ name: equipment.name, status: equipment.status, room: location.name })
      .from(equipment)
      .innerJoin(location, eq(location.id, equipment.locationId))
      .where(eq(equipment.id, id));
    if (!row) throw new NotFoundError("No such equipment");
    return { type, id, name: row.name, room: row.room, live: row.status === "active" };
  }
  if (type === "vessel") {
    const [row] = await tx
      .select({ name: vessel.name, status: vessel.status, room: location.name })
      .from(vessel)
      .innerJoin(location, eq(location.id, vessel.locationId))
      .where(eq(vessel.id, id));
    if (!row) throw new NotFoundError("No such vessel");
    return { type, id, name: row.name, room: row.room, live: row.status === "active" };
  }
  const [row] = await tx.select({ name: plant.name, status: plant.status }).from(plant).where(eq(plant.id, id));
  if (!row) throw new NotFoundError("No such plant");
  const home = await plantHome(tx, id);
  const room = home ? (await assertScope(tx, home.type, home.id)).room : "";
  return { type, id, name: row.name, room, live: row.status === "alive" };
}

/** assertScope for many scopes at once (task lists, summaries), plus each plant's home. Keyed "type:id". */
export async function scopeInfos(
  tx: Executor,
  scopes: ScopeRef[],
): Promise<{ info: Map<string, ScopeInfo>; homes: Map<string, ScopeRef> }> {
  const ids = (t: UpkeepScope) => scopes.filter((s) => s.type === t).map((s) => s.id);
  const plantIds = ids("plant");
  const homes = new Map<string, ScopeRef>();
  const plants = plantIds.length
    ? await tx
        .select({ id: plant.id, name: plant.name, status: plant.status })
        .from(plant)
        .where(inArray(plant.id, plantIds))
    : [];
  const placed = plantIds.length
    ? await tx
        .select({ plantId: placement.plantId, systemId: site.systemId, vesselId: placement.vesselId })
        .from(placement)
        .leftJoin(site, eq(site.id, placement.siteId))
        .where(and(inArray(placement.plantId, plantIds), isNull(placement.validTo)))
    : [];
  for (const p of placed) {
    if (p.systemId) homes.set(p.plantId, { type: "system", id: p.systemId });
    else if (p.vesselId) homes.set(p.plantId, { type: "vessel", id: p.vesselId });
  }
  const homeIds = (t: UpkeepScope) => [...homes.values()].filter((h) => h.type === t).map((h) => h.id);
  const eqIds = ids("equipment");
  const sysIds = [...new Set([...ids("system"), ...homeIds("system")])];
  const vesIds = [...new Set([...ids("vessel"), ...homeIds("vessel")])];
  const systems = sysIds.length
    ? await tx
        .select({ id: system.id, name: system.name, status: system.status, room: location.name, type: system.type })
        .from(system)
        .innerJoin(location, eq(location.id, system.locationId))
        .where(inArray(system.id, sysIds))
    : [];
  const vessels = vesIds.length
    ? await tx
        .select({ id: vessel.id, name: vessel.name, status: vessel.status, room: location.name })
        .from(vessel)
        .innerJoin(location, eq(location.id, vessel.locationId))
        .where(inArray(vessel.id, vesIds))
    : [];
  const tools = eqIds.length
    ? await tx
        .select({ id: equipment.id, name: equipment.name, status: equipment.status, room: location.name })
        .from(equipment)
        .innerJoin(location, eq(location.id, equipment.locationId))
        .where(inArray(equipment.id, eqIds))
    : [];
  const info = new Map<string, ScopeInfo>();
  for (const r of tools)
    info.set(`equipment:${r.id}`, {
      type: "equipment",
      id: r.id,
      name: r.name,
      room: r.room,
      live: r.status === "active",
    });
  for (const r of systems)
    info.set(`system:${r.id}`, {
      type: "system",
      id: r.id,
      name: r.name,
      room: r.room,
      live: r.status !== "retired",
      systemType: r.type as SystemType,
    });
  for (const r of vessels)
    info.set(`vessel:${r.id}`, { type: "vessel", id: r.id, name: r.name, room: r.room, live: r.status === "active" });
  for (const p of plants) {
    const h = homes.get(p.id);
    const room = h ? (info.get(`${h.type}:${h.id}`)?.room ?? "") : "";
    info.set(`plant:${p.id}`, { type: "plant", id: p.id, name: p.name, room, live: p.status === "alive" });
  }
  return { info, homes };
}

/** The system (site placement) or vessel a plant lives in now, if any. */
export async function plantHome(tx: Executor, plantId: string): Promise<ScopeRef | null> {
  const [row] = await tx
    .select({ systemId: site.systemId, vesselId: placement.vesselId })
    .from(placement)
    .leftJoin(site, eq(site.id, placement.siteId))
    .where(and(eq(placement.plantId, plantId), isNull(placement.validTo)));
  if (!row) return null;
  return row.systemId
    ? { type: "system", id: row.systemId }
    : row.vesselId
      ? { type: "vessel", id: row.vesselId }
      : null;
}

/** Pot care that belongs to the pot, not to a plant: with one plant in it, a log on that plant counts for the pot. */
const POT_KINDS: readonly CareKind[] = ["water", "rotate"];

/**
 * Reservoir kinds logged on a plant act on the shared reservoir: they go to the plant's system (design §5.3).
 * Pot kinds (water, turn) do too when the plant is alone in its system, the system has that reminder and the
 * plant has none of its own, so a watering logged on the plant (the API, an assistant) resets the pot's reminder
 * like the pot's tile in the app does. With several plants the pot is shared and nothing is guessed.
 */
export async function resolveScope(tx: Executor, type: UpkeepScope, id: string, kind: CareKind): Promise<ScopeRef> {
  await assertScope(tx, type, id);
  if (type !== "plant") return { type, id };
  const reservoir = RESERVOIR_KINDS.includes(kind);
  if (!reservoir && !POT_KINDS.includes(kind)) return { type, id };
  const home = await plantHome(tx, id);
  if (home?.type !== "system") return { type, id };
  if (reservoir) return home;
  const ruleOf = (s: ScopeRef) =>
    tx
      .select({ id: careRule.id })
      .from(careRule)
      .where(and(eq(careRule.scopeType, s.type), eq(careRule.scopeId, s.id), eq(careRule.kind, kind)))
      .limit(1);
  const [own] = await ruleOf({ type, id });
  const [shared] = await ruleOf(home);
  if (own || !shared) return { type, id };
  const living = await tx
    .select({ id: plant.id })
    .from(placement)
    .innerJoin(site, eq(site.id, placement.siteId))
    .innerJoin(plant, eq(plant.id, placement.plantId))
    .where(and(eq(site.systemId, home.id), isNull(placement.validTo), eq(plant.status, "alive")))
    .limit(2);
  return living.length === 1 ? home : { type, id };
}

/** When it happened: the given time (a queued write keeps when it was made), never later than now. */
export const when = (at?: string) => {
  const now = clockNow();
  if (!at) return now;
  const d = new Date(at);
  return d > now ? now : d;
};

/** A care scope as an activity target, with its room. */
export async function scopeTarget(tx: Executor, scope: ScopeRef) {
  const info = await assertScope(tx, scope.type, scope.id);
  return { target: { type: scope.type, id: scope.id, label: info.name }, placeId: await placeOf(tx, scope) };
}

/** maintenance.source follows who logged it: user, automation, node, or assistant (MB-2). */
const sourceOfActor = () =>
  currentActor()?.type === "automation" ? "automation" : currentActor()?.type === "assistant" ? "assistant" : "user";

/** Care kinds a pot node's button can log (MG design, Button). */
const PRESS_KINDS: readonly CareKind[] = ["water", "top_up", "fertilize", "mist", "check"];

/**
 * A log of a button kind on a passive pot (or a plant in one) locks the pot's row until the transaction ends: a
 * press takes the same lock before it checks for a recent log, so an app log and a press at the same moment see
 * each other (the press then does nothing). Other systems and kinds take no lock.
 */
async function lockPot(tx: Executor, scope: ScopeRef, kind: CareKind): Promise<void> {
  if (!PRESS_KINDS.includes(kind)) return;
  const home = scope.type === "plant" ? await plantHome(tx, scope.id) : scope;
  if (home?.type !== "system") return;
  await tx
    .select({ id: system.id })
    .from(system)
    .where(and(eq(system.id, home.id), inArray(system.type, [...PASSIVE_POT_TYPES])))
    .for("update");
}

/** `quiet`: the caller writes the activity entry itself (a task done → one "task.done" entry). */
export async function addMaintenance(
  tx: Executor,
  input: MaintenanceInput,
  opts: { quiet?: boolean; source?: "node" } = {},
): Promise<{ id: string; time: string; scope: ScopeRef; uses: UseView[] }> {
  assertEquipmentKind(input.scope_type, input.kind);
  const scope = await resolveScope(tx, input.scope_type, input.scope_id, input.kind);
  await lockPot(tx, scope, input.kind);
  const [row] = await tx
    .insert(maintenance)
    .values({
      scopeType: scope.type,
      scopeId: scope.id,
      kind: input.kind,
      time: when(input.at),
      data: input.data ?? {},
      note: input.note?.trim() || null,
      source: opts.source ?? sourceOfActor(),
    })
    .returning();
  const uses = await writeUses(tx, input.uses ?? [], {
    time: row!.time,
    target: scope,
    context: "care",
    maintenanceId: row!.id,
  });
  await clearSnooze(tx, scope, input.kind);
  emitCareLogged({ scope, kind: input.kind, data: { ...(input.data ?? {}) } });
  if (input.kind === "repot") await startForRepot(tx, scope, row!.time, row!.id);
  if (!opts.quiet) {
    await record(tx, {
      action: "care.log",
      ...(await scopeTarget(tx, scope)),
      entry: { type: "maintenance", id: row!.id },
      data: {
        kind: input.kind,
        ...(input.data ?? {}),
        note: row!.note,
        at: row!.time.toISOString(),
        ...usesData(uses),
      },
    });
  }
  return { id: row!.id, time: row!.time.toISOString(), scope, uses };
}

const MANY_USES = "Products used can only go on one log: log the care on each target separately to record them";

/**
 * The same care on several targets, all or nothing. Every target is resolved first (404 for a missing one, before
 * anything is written: the care-logged listeners can't be rolled back), then targets that resolve to the same scope
 * are logged once (two batches in one tray, two plants topping up one tote). Products used only with one target.
 */
export async function addMaintenanceMany(
  tx: Executor,
  inputs: MaintenanceInput[],
): Promise<{ id: string; time: string; scope: ScopeRef; uses: UseView[] }[]> {
  const seen = new Set<string>();
  const kept: MaintenanceInput[] = [];
  for (const input of inputs) {
    const scope = await resolveScope(tx, input.scope_type, input.scope_id, input.kind);
    const key = `${scope.type}:${scope.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    kept.push({ ...input, scope_type: scope.type, scope_id: scope.id });
  }
  if (kept.length > 1 && kept.some((i) => i.uses?.length)) throw invalid(MANY_USES);
  // The pots these logs lock, taken in id order up front: two batches over the same pots never wait on each other
  // in a circle (a press takes one pot's lock only).
  const pots = new Set<string>();
  for (const input of kept) {
    if (!PRESS_KINDS.includes(input.kind)) continue;
    const scope = { type: input.scope_type, id: input.scope_id } as ScopeRef;
    const home = scope.type === "plant" ? await plantHome(tx, scope.id) : scope;
    if (home?.type === "system") pots.add(home.id);
  }
  for (const id of [...pots].sort()) await lockPot(tx, { type: "system", id }, "water");
  const out = [];
  for (const input of kept) out.push(await addMaintenance(tx, input));
  return out;
}

export async function deleteMaintenance(tx: Executor, id: string): Promise<void> {
  const rows = await tx.delete(maintenance).where(eq(maintenance.id, id)).returning();
  if (!rows.length) throw new NotFoundError("No such log entry");
  const m = rows[0]!;
  if (m.kind === "repot") await removeForMaintenance(tx, m.id);
  await record(tx, {
    action: "care.delete",
    ...(await scopeTarget(tx, { type: m.scopeType as UpkeepScope, id: m.scopeId })),
    entry: { type: "maintenance", id: m.id },
    data: { kind: m.kind, at: m.time.toISOString() },
  });
}

export async function listMaintenance(
  tx: Executor,
  q: { scope_type: UpkeepScope; scope_id: string; kind?: CareKind; limit?: number },
): Promise<MaintenanceEntry[]> {
  const rows = await tx
    .select()
    .from(maintenance)
    .where(
      and(
        eq(maintenance.scopeType, q.scope_type),
        eq(maintenance.scopeId, q.scope_id),
        q.kind ? eq(maintenance.kind, q.kind) : undefined,
      ),
    )
    .orderBy(desc(maintenance.time))
    .limit(q.limit ?? 200);
  return rows.map((r) => ({
    id: r.id,
    kind: r.kind as CareKind,
    time: r.time.toISOString(),
    data: r.data,
    note: r.note,
  }));
}

export async function addReading(
  tx: Executor,
  input: ReadingInput,
  opts: { quiet?: boolean } = {},
): Promise<{ entry_id: string; time: string; scope: ScopeRef }> {
  const scope = await resolveScope(tx, input.scope_type, input.scope_id, "reading");
  const entryId = crypto.randomUUID();
  const time = when(input.at);
  const values = READING_METRICS.filter((m) => input[m] !== undefined).map((metric) => ({
    entryId,
    scopeType: scope.type,
    scopeId: scope.id,
    time,
    metric,
    value: input[metric]!,
    note: input.note?.trim() || null,
  }));
  await tx.insert(manualReading).values(values);
  await clearSnooze(tx, scope, "reading");
  if (!opts.quiet) {
    const metrics = Object.fromEntries(values.map((v) => [v.metric, v.value]));
    await record(tx, {
      action: "reading.add",
      ...(await scopeTarget(tx, scope)),
      entry: { type: "reading", id: entryId },
      data: { ...metrics, at: time.toISOString() },
    });
  }
  return { entry_id: entryId, time: time.toISOString(), scope };
}

/** Deletes one logged reading (all its metrics); returns the scope it was on. */
export async function deleteReading(tx: Executor, entryId: string): Promise<ScopeRef> {
  const rows = await tx.delete(manualReading).where(eq(manualReading.entryId, entryId)).returning();
  if (!rows.length) throw new NotFoundError("No such reading");
  const scope = { type: rows[0]!.scopeType as UpkeepScope, id: rows[0]!.scopeId };
  const metrics = Object.fromEntries(rows.map((r) => [r.metric, r.value]));
  await record(tx, {
    action: "reading.delete",
    ...(await scopeTarget(tx, scope)),
    entry: { type: "reading", id: entryId },
    data: metrics,
  });
  return scope;
}

/** Doing something ends its snooze: the next due date comes from this log entry. */
async function clearSnooze(tx: Executor, scope: ScopeRef, kind: CareKind): Promise<void> {
  await tx
    .update(careRule)
    .set({ snoozedUntil: null })
    .where(and(eq(careRule.scopeType, scope.type), eq(careRule.scopeId, scope.id), eq(careRule.kind, kind)));
}

export async function latestReadings(tx: Executor, type: CareScope, id: string): Promise<LatestReadings> {
  const rows = await tx
    .selectDistinctOn([manualReading.metric])
    .from(manualReading)
    .where(and(eq(manualReading.scopeType, type), eq(manualReading.scopeId, id)))
    .orderBy(manualReading.metric, desc(manualReading.time));
  return Object.fromEntries(rows.map((r) => [r.metric, { value: r.value, time: r.time.toISOString() }]));
}

/** latestReadings of every scope in one query. Keyed "type:id". */
export async function latestReadingsAll(tx: Executor): Promise<Map<string, LatestReadings>> {
  const rows = await tx
    .selectDistinctOn([manualReading.scopeType, manualReading.scopeId, manualReading.metric])
    .from(manualReading)
    .orderBy(manualReading.scopeType, manualReading.scopeId, manualReading.metric, desc(manualReading.time));
  const out = new Map<string, LatestReadings>();
  for (const r of rows) {
    const k = `${r.scopeType}:${r.scopeId}`;
    out.set(k, { ...out.get(k), [r.metric]: { value: r.value, time: r.time.toISOString() } });
  }
  return out;
}
