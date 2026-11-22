import { type CareKind, type CareScope, type MaintenanceInput, RESERVOIR_KINDS, READING_METRICS, type ReadingInput, type ReadingMetric } from "@hydrocore/shared";
import { and, desc, eq, isNull } from "drizzle-orm";
import { careRule, location, maintenance, manualReading, placement, plant, site, system, vessel } from "../db/schema.js";
import { NotFoundError } from "../errors.js";
import type { Executor } from "../places/service.js";

export type ScopeRef = { type: CareScope; id: string };
export type ScopeInfo = ScopeRef & { name: string; room: string; live: boolean };

/** Name, room and liveness of a care scope; 404 when it doesn't exist. Logging on a non-live scope is allowed (history). */
export async function assertScope(tx: Executor, type: CareScope, id: string): Promise<ScopeInfo> {
  if (type === "system") {
    const [row] = await tx.select({ name: system.name, status: system.status, room: location.name }).from(system).innerJoin(location, eq(location.id, system.locationId)).where(eq(system.id, id));
    if (!row) throw new NotFoundError("No such system");
    return { type, id, name: row.name, room: row.room, live: row.status !== "retired" };
  }
  if (type === "vessel") {
    const [row] = await tx.select({ name: vessel.name, status: vessel.status, room: location.name }).from(vessel).innerJoin(location, eq(location.id, vessel.locationId)).where(eq(vessel.id, id));
    if (!row) throw new NotFoundError("No such vessel");
    return { type, id, name: row.name, room: row.room, live: row.status === "active" };
  }
  const [row] = await tx.select({ name: plant.name, status: plant.status }).from(plant).where(eq(plant.id, id));
  if (!row) throw new NotFoundError("No such plant");
  const home = await plantHome(tx, id);
  const room = home ? (await assertScope(tx, home.type, home.id)).room : "";
  return { type, id, name: row.name, room, live: row.status === "alive" };
}

/** The system (site placement) or vessel a plant lives in now, if any. */
export async function plantHome(tx: Executor, plantId: string): Promise<ScopeRef | null> {
  const [row] = await tx
    .select({ systemId: site.systemId, vesselId: placement.vesselId })
    .from(placement)
    .leftJoin(site, eq(site.id, placement.siteId))
    .where(and(eq(placement.plantId, plantId), isNull(placement.validTo)));
  if (!row) return null;
  return row.systemId ? { type: "system", id: row.systemId } : row.vesselId ? { type: "vessel", id: row.vesselId } : null;
}

/** Reservoir kinds logged on a plant act on the shared reservoir: they go to the plant's system (design §5.3). */
async function resolveScope(tx: Executor, type: CareScope, id: string, kind: CareKind): Promise<ScopeRef> {
  await assertScope(tx, type, id);
  if (type !== "plant" || !RESERVOIR_KINDS.includes(kind)) return { type, id };
  const home = await plantHome(tx, id);
  return home?.type === "system" ? home : { type, id };
}

const when = (at?: string) => (at ? new Date(at) : new Date());

export async function addMaintenance(tx: Executor, input: MaintenanceInput, source = "user"): Promise<{ id: string; time: string; scope: ScopeRef }> {
  const scope = await resolveScope(tx, input.scope_type, input.scope_id, input.kind);
  const [row] = await tx
    .insert(maintenance)
    .values({ scopeType: scope.type, scopeId: scope.id, kind: input.kind, time: when(input.at), data: input.data ?? {}, note: input.note?.trim() || null, source })
    .returning();
  await clearSnooze(tx, scope, input.kind);
  return { id: row!.id, time: row!.time.toISOString(), scope };
}

export async function deleteMaintenance(tx: Executor, id: string): Promise<void> {
  const rows = await tx.delete(maintenance).where(eq(maintenance.id, id)).returning({ id: maintenance.id });
  if (!rows.length) throw new NotFoundError("No such log entry");
}

export async function listMaintenance(tx: Executor, q: { scope_type: CareScope; scope_id: string; kind?: CareKind }) {
  const rows = await tx
    .select()
    .from(maintenance)
    .where(and(eq(maintenance.scopeType, q.scope_type), eq(maintenance.scopeId, q.scope_id), q.kind ? eq(maintenance.kind, q.kind) : undefined))
    .orderBy(desc(maintenance.time))
    .limit(200);
  return rows.map((r) => ({ id: r.id, kind: r.kind as CareKind, time: r.time.toISOString(), data: r.data, note: r.note }));
}

export async function addReading(tx: Executor, input: ReadingInput): Promise<{ entry_id: string; time: string; scope: ScopeRef }> {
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
  return { entry_id: entryId, time: time.toISOString(), scope };
}

/** Deletes one logged reading (all its metrics); returns the scope it was on. */
export async function deleteReading(tx: Executor, entryId: string): Promise<ScopeRef> {
  const rows = await tx.delete(manualReading).where(eq(manualReading.entryId, entryId)).returning({ type: manualReading.scopeType, id: manualReading.scopeId });
  if (!rows.length) throw new NotFoundError("No such reading");
  return { type: rows[0]!.type as CareScope, id: rows[0]!.id };
}

/** Doing something ends its snooze: the next due date comes from this log entry. */
async function clearSnooze(tx: Executor, scope: ScopeRef, kind: CareKind): Promise<void> {
  await tx
    .update(careRule)
    .set({ snoozedUntil: null })
    .where(and(eq(careRule.scopeType, scope.type), eq(careRule.scopeId, scope.id), eq(careRule.kind, kind)));
}

export type LatestReadings = Partial<Record<ReadingMetric, { value: number; time: string }>>;

export async function latestReadings(tx: Executor, type: CareScope, id: string): Promise<LatestReadings> {
  const rows = await tx
    .selectDistinctOn([manualReading.metric])
    .from(manualReading)
    .where(and(eq(manualReading.scopeType, type), eq(manualReading.scopeId, id)))
    .orderBy(manualReading.metric, desc(manualReading.time));
  return Object.fromEntries(rows.map((r) => [r.metric, { value: r.value, time: r.time.toISOString() }]));
}
