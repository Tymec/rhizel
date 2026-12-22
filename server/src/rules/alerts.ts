import {
  type AlertKind,
  type AlertScope,
  type AlertSeverity,
  type AlertView,
  alertWords,
  type TimelineEvent,
} from "@rhizel/shared";
import { and, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { currentActor } from "../activity/context.js";
import { placeOf, record } from "../activity/record.js";
import { clockNow } from "../clock.js";
import { type Executor, isUuid } from "../db/client.js";
import { alert, node, rack, reservoir, system } from "../db/schema.js";
import { ConflictError, NotFoundError } from "../errors.js";
import { isTestNode, testNodeSql } from "../sim/testData.js";

export type AlertRow = typeof alert.$inferSelect;
export type AlertChange = "opened" | "raised" | "lowered" | "closed";
export type AlertKey = { scopeType: AlertScope; scopeId: string; kind: AlertKind; metric: string | null };
export type AlertWant = { severity: AlertSeverity; value: number | null; limit: number | null; test: boolean } | null;

export type ScopeInfo = { name: string; systemIds: string[]; ownerSystemId: string | null; test: boolean };

type ScopeResolver = (db: Executor, id: string) => Promise<ScopeInfo>;
/**
 * Scopes whose names live in a module this one must not import (MQ: `external`, whose module the rules engine may
 * never reach). The module registers its own at start; until then such an alert shows as "A sensor".
 */
const resolvers = new Map<AlertScope, ScopeResolver>();
export function registerScopeInfo(type: AlertScope, fn: ScopeResolver): void {
  resolvers.set(type, fn);
}

/** Systems that drink from a reservoir: its own and those whose spots point at it. */
async function reservoirSystems(db: Executor, reservoirId: string): Promise<{ owner: string; ids: string[] }> {
  const [r] = await db.select({ systemId: reservoir.systemId }).from(reservoir).where(eq(reservoir.id, reservoirId));
  if (!r) return { owner: "", ids: [] };
  const rows = (await db.execute(sql`
    SELECT DISTINCT s.system_id AS id FROM site s JOIN system y ON y.id = s.system_id
    WHERE s.reservoir_id = ${reservoirId} AND s.status = 'active' AND y.status <> 'retired'`)) as unknown as {
    id: string;
  }[];
  return { owner: r.systemId, ids: [...new Set([r.systemId, ...rows.map((x) => x.id)])] };
}

/** The name an alert shows under, the systems it shows on, and whether it's test data. */
export async function scopeInfo(db: Executor, type: AlertScope, id: string): Promise<ScopeInfo> {
  const resolver = resolvers.get(type);
  if (resolver) return resolver(db, id);
  if (type === "external") return { name: "A sensor", systemIds: [], ownerSystemId: null, test: false };
  if (type === "system") {
    const [s] = await db.select({ name: system.name, isTest: system.isTest }).from(system).where(eq(system.id, id));
    return { name: s?.name ?? "A system", systemIds: s ? [id] : [], ownerSystemId: s ? id : null, test: !!s?.isTest };
  }
  if (type === "reservoir") {
    const { owner, ids } = await reservoirSystems(db, id);
    const [s] = owner
      ? await db.select({ name: system.name, isTest: system.isTest }).from(system).where(eq(system.id, owner))
      : [];
    return { name: s?.name ?? "A reservoir", systemIds: ids, ownerSystemId: owner || null, test: !!s?.isTest };
  }
  if (type === "rack") {
    const [rk] = await db.select({ name: rack.name, locationId: rack.locationId }).from(rack).where(eq(rack.id, id));
    const rackSystems = await db
      .select({ id: system.id, isTest: system.isTest })
      .from(system)
      .where(and(eq(system.rackId, id), sql`${system.status} <> 'retired'`));
    const rackNodes = (await db.execute(sql`
      SELECT ${testNodeSql("n")} AS test FROM node n WHERE n.rack_id = ${id} AND n.status <> 'removed'`)) as unknown as {
      test: boolean;
    }[];
    const test =
      rackNodes.length > 0
        ? rackNodes.every((n) => n.test)
        : rackSystems.length > 0 && rackSystems.every((s) => s.isTest);
    return {
      name: rk?.name ?? "A rack",
      systemIds: rackSystems.map((s) => s.id),
      ownerSystemId: rackSystems[0]?.id ?? null,
      test,
    };
  }
  if (id === "broker") return { name: "All nodes", systemIds: [], ownerSystemId: null, test: false };
  const [n] = await db.select({ name: node.name }).from(node).where(eq(node.id, id));
  const bound = (await db.execute(sql`
    SELECT DISTINCT CASE WHEN b.target_type = 'system' THEN b.target_id ELSE r.system_id END AS id
    FROM binding b LEFT JOIN reservoir r ON b.target_type = 'reservoir' AND r.id = b.target_id
    WHERE b.node_id = ${id} AND b.valid_to IS NULL`)) as unknown as { id: string | null }[];
  const ids = bound.map((b) => b.id).filter((x): x is string => !!x);
  return { name: n?.name ?? id, systemIds: ids, ownerSystemId: ids[0] ?? null, test: await isTestNode(db, id) };
}

/** `cache`: scope lookups shared across one list (many alerts share a few scopes). */
export async function alertView(
  db: Executor,
  a: AlertRow,
  cache?: Map<string, Promise<ScopeInfo>>,
): Promise<AlertView> {
  const key = `${a.scopeType}:${a.scopeId}`;
  let pending = cache?.get(key);
  if (!pending) {
    pending = scopeInfo(db, a.scopeType as AlertScope, a.scopeId);
    cache?.set(key, pending);
  }
  const info = await pending;
  return {
    id: a.id,
    scope: { type: a.scopeType as AlertScope, id: a.scopeId, name: info.name, system_ids: info.systemIds },
    kind: a.kind as AlertKind,
    metric: a.metric,
    severity: a.severity as AlertSeverity,
    opened_at: a.openedAt.toISOString(),
    closed_at: a.closedAt?.toISOString() ?? null,
    acked_at: a.ackedAt?.toISOString() ?? null,
    value: a.value,
    limit: a.limit,
    test: a.test,
  };
}

/** The activity entry's target: the system it's on (a reservoir's own system), or the node. */
async function alertTarget(db: Executor, type: AlertScope, id: string, info: ScopeInfo) {
  if (type === "node") return { target: { type: "node", id, label: info.name }, placeId: null };
  if (type === "rack") {
    const [rk] = await db.select({ locationId: rack.locationId }).from(rack).where(eq(rack.id, id));
    return { target: { type: "rack", id, label: info.name }, placeId: rk?.locationId ?? null };
  }
  if (!info.ownerSystemId) return {};
  return {
    target: { type: "system", id: info.ownerSystemId, label: info.name },
    placeId: await placeOf(db, { type: "system", id: info.ownerSystemId }),
  };
}

const RANK: Record<AlertSeverity, number> = { warning: 0, critical: 1 };

/**
 * Brings the one open alert for `key` in line with `want`: opens it, raises or lowers it in place, closes it, or
 * leaves it. Each change is logged as the current actor (the sensor check) with `reason`. A raise is notified
 * again, so it clears "Got it" and the last send.
 */
export async function syncAlert(
  db: Executor,
  key: AlertKey,
  want: AlertWant,
  now: Date,
  reason: Record<string, unknown> = {},
): Promise<{ alert: AlertRow; change: AlertChange } | null> {
  const where = and(
    eq(alert.scopeType, key.scopeType),
    eq(alert.scopeId, key.scopeId),
    eq(alert.kind, key.kind),
    key.metric === null ? isNull(alert.metric) : eq(alert.metric, key.metric),
    isNull(alert.closedAt),
  );
  const [open] = await db.select().from(alert).where(where);
  let row: AlertRow;
  let change: AlertChange;
  if (!open) {
    if (!want) return null;
    const inserted = await db
      .insert(alert)
      .values({ ...key, severity: want.severity, value: want.value, limit: want.limit, test: want.test, openedAt: now })
      .onConflictDoNothing()
      .returning();
    if (!inserted[0]) return null;
    row = inserted[0];
    change = "opened";
  } else if (!want) {
    // The value it came back to, for "back to 24.8 °C".
    const back = typeof reason.value === "number" ? { value: reason.value } : {};
    [row] = (await db
      .update(alert)
      .set({ closedAt: now, ...back })
      .where(eq(alert.id, open.id))
      .returning()) as [AlertRow];
    change = "closed";
  } else if (want.severity !== open.severity) {
    const raised = RANK[want.severity] > RANK[open.severity as AlertSeverity];
    [row] = (await db
      .update(alert)
      .set({
        severity: want.severity,
        value: want.value,
        limit: want.limit,
        ...(raised && { ackedAt: null, ackedBy: null, notifiedAt: null, heldAt: null }),
      })
      .where(eq(alert.id, open.id))
      .returning()) as [AlertRow];
    change = raised ? "raised" : "lowered";
  } else {
    if (want.value !== open.value)
      await db.update(alert).set({ value: want.value, limit: want.limit }).where(eq(alert.id, open.id));
    return null;
  }
  await recordChange(db, row, change, reason);
  return { alert: row, change };
}

async function recordChange(
  db: Executor,
  row: AlertRow,
  change: AlertChange,
  reason: Record<string, unknown>,
): Promise<void> {
  const scopeType = row.scopeType as AlertScope;
  const info = await scopeInfo(db, scopeType, row.scopeId);
  const action = {
    opened: "alert.open",
    raised: "alert.raise",
    lowered: "alert.lower",
    closed: "alert.close",
  } as const;
  await record(db, {
    action: action[change],
    ...(await alertTarget(db, scopeType, row.scopeId, info)),
    entry: { type: "alert", id: row.id },
    data: {
      kind: row.kind,
      metric: row.metric,
      severity: row.severity,
      text: alertWords(row as Parameters<typeof alertWords>[0]),
      scope: { type: scopeType, id: row.scopeId },
    },
    reason,
  });
}

/**
 * An open alert's "Got it" no longer counts: what it warns about went away and came back while the alert was held
 * open. It is told again like a raise. Null when there is no open alert or nobody said "Got it".
 */
export async function reopenAcked(
  db: Executor,
  key: AlertKey,
  reason: Record<string, unknown>,
): Promise<{ alert: AlertRow; change: AlertChange } | null> {
  const [row] = await db
    .update(alert)
    .set({ ackedAt: null, ackedBy: null, notifiedAt: null, heldAt: null })
    .where(
      and(
        eq(alert.scopeType, key.scopeType),
        eq(alert.scopeId, key.scopeId),
        eq(alert.kind, key.kind),
        key.metric === null ? isNull(alert.metric) : eq(alert.metric, key.metric),
        isNull(alert.closedAt),
        isNotNull(alert.ackedAt),
      ),
    )
    .returning();
  if (!row) return null;
  await recordChange(db, row, "raised", reason);
  return { alert: row, change: "raised" };
}

export type AlertQuery = { system_id?: string; node_id?: string; open?: boolean; days?: number };

/**
 * Open alerts first (urgent, then newest), then those closed in the last `days` (30). A system's alerts: its
 * own, its reservoir's (shared ones too), and those of the nodes bound to it.
 */
export async function listAlerts(db: Executor, q: AlertQuery, now = clockNow()): Promise<AlertView[]> {
  const since = new Date(now.getTime() - (q.days ?? 30) * 86_400_000);
  const scope = q.system_id
    ? sql`AND (
        (a.scope_type = 'system' AND a.scope_id = ${q.system_id})
        OR (a.scope_type = 'reservoir' AND a.scope_id IN (
          SELECT id::text FROM reservoir WHERE system_id = ${q.system_id}
          UNION SELECT reservoir_id::text FROM site WHERE system_id = ${q.system_id} AND reservoir_id IS NOT NULL))
        OR (a.scope_type = 'rack' AND a.scope_id IN (
          SELECT rack_id::text FROM system WHERE id = ${q.system_id} AND rack_id IS NOT NULL))
        OR (a.scope_type = 'node' AND a.scope_id IN (
          SELECT b.node_id FROM binding b WHERE b.valid_to IS NULL AND (
            (b.target_type = 'system' AND b.target_id = ${q.system_id})
            OR (b.target_type = 'reservoir' AND b.target_id IN (
              SELECT id FROM reservoir WHERE system_id = ${q.system_id}
              UNION SELECT reservoir_id FROM site WHERE system_id = ${q.system_id} AND reservoir_id IS NOT NULL))))))`
    : sql``;
  const byNode = q.node_id ? sql`AND a.scope_type = 'node' AND a.scope_id = ${q.node_id}` : sql``;
  const when = q.open
    ? sql`a.closed_at IS NULL`
    : sql`(a.closed_at IS NULL OR a.closed_at >= ${since.toISOString()}::timestamptz)`;
  const ids = (await db.execute(sql`
    SELECT a.id FROM alert a WHERE ${when} ${scope} ${byNode}
    ORDER BY (a.closed_at IS NULL) DESC, (a.closed_at IS NULL AND a.severity = 'critical') DESC,
      coalesce(a.closed_at, a.opened_at) DESC
    LIMIT 500`)) as unknown as { id: string }[];
  if (!ids.length) return [];
  const rows = await db
    .select()
    .from(alert)
    .where(
      inArray(
        alert.id,
        ids.map((r) => r.id),
      ),
    );
  const byId = new Map(rows.map((r) => [r.id, r]));
  const cache = new Map<string, Promise<ScopeInfo>>();
  return Promise.all(ids.map((r) => alertView(db, byId.get(r.id)!, cache)));
}

/** "Got it": stops the repeats and drops it off Today; it stays open until the condition clears. */
export async function ackAlert(db: Executor, id: string, now = clockNow()): Promise<AlertView> {
  const [row] = isUuid(id) ? await db.select().from(alert).where(eq(alert.id, id)) : [];
  if (!row) throw new NotFoundError("No such alert");
  if (row.closedAt) throw new ConflictError("This alert has cleared already.");
  if (row.ackedAt) return alertView(db, row);
  const [acked] = await db
    .update(alert)
    .set({ ackedAt: now, ackedBy: currentActor()?.label ?? null })
    .where(eq(alert.id, id))
    .returning();
  const info = await scopeInfo(db, row.scopeType as AlertScope, row.scopeId);
  await record(db, {
    action: "alert.ack",
    ...(await alertTarget(db, row.scopeType as AlertScope, row.scopeId, info)),
    entry: { type: "alert", id },
    data: { kind: row.kind, metric: row.metric, text: alertWords(row as Parameters<typeof alertWords>[0]) },
  });
  return alertView(db, acked!);
}

/** A system's alerts opening and clearing, for its History. */
export async function alertTimeline(db: Executor, systemId: string): Promise<TimelineEvent[]> {
  const rows = (await db.execute(sql`
    SELECT id, time, action, data FROM activity
    WHERE action IN ('alert.open', 'alert.close') AND target_type = 'system' AND target_id = ${systemId}`)) as unknown as {
    id: string;
    time: string;
    action: string;
    data: Record<string, unknown>;
  }[];
  return rows.map((r) => ({
    id: `alert:${r.id}`,
    time: new Date(r.time).toISOString(),
    kind: "alert" as const,
    data: { ...r.data, change: r.action === "alert.open" ? "opened" : "closed" },
  }));
}
