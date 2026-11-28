import { type AlertKind, type AlertScope, type AlertSeverity, type AlertView, alertWords } from "@rhizel/shared";
import { and, eq, isNull, sql } from "drizzle-orm";
import { placeOf, record } from "../activity/record.js";
import type { Executor } from "../db/client.js";
import { alert, node, reservoir, system } from "../db/schema.js";

export type AlertRow = typeof alert.$inferSelect;
export type AlertChange = "opened" | "raised" | "lowered" | "closed";
export type AlertKey = { scopeType: AlertScope; scopeId: string; kind: AlertKind; metric: string | null };
export type AlertWant = { severity: AlertSeverity; value: number | null; limit: number | null; test: boolean } | null;

type ScopeInfo = { name: string; systemIds: string[]; ownerSystemId: string | null; test: boolean };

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
  if (id === "broker") return { name: "All nodes", systemIds: [], ownerSystemId: null, test: false };
  const [n] = await db.select({ name: node.name, simulated: node.simulated }).from(node).where(eq(node.id, id));
  const bound = (await db.execute(sql`
    SELECT DISTINCT CASE WHEN b.target_type = 'system' THEN b.target_id ELSE r.system_id END AS id
    FROM binding b LEFT JOIN reservoir r ON b.target_type = 'reservoir' AND r.id = b.target_id
    WHERE b.node_id = ${id} AND b.valid_to IS NULL`)) as unknown as { id: string | null }[];
  const ids = bound.map((b) => b.id).filter((x): x is string => !!x);
  return { name: n?.name ?? id, systemIds: ids, ownerSystemId: ids[0] ?? null, test: !!n?.simulated };
}

export async function alertView(db: Executor, a: AlertRow): Promise<AlertView> {
  const info = await scopeInfo(db, a.scopeType as AlertScope, a.scopeId);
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
export async function alertTarget(db: Executor, type: AlertScope, id: string, info: ScopeInfo) {
  if (type === "node") return { target: { type: "node", id, label: info.name }, placeId: null };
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
  const info = await scopeInfo(db, key.scopeType, key.scopeId);
  const action = {
    opened: "alert.open",
    raised: "alert.raise",
    lowered: "alert.lower",
    closed: "alert.close",
  } as const;
  await record(db, {
    action: action[change],
    ...(await alertTarget(db, key.scopeType, key.scopeId, info)),
    entry: { type: "alert", id: row.id },
    data: {
      kind: row.kind,
      metric: row.metric,
      severity: row.severity,
      text: alertWords(row as Parameters<typeof alertWords>[0]),
      scope: { type: key.scopeType, id: key.scopeId },
    },
    reason,
  });
  return { alert: row, change };
}
