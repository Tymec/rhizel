import { sql } from "drizzle-orm";
import type { Executor } from "../db/client.js";
import { inUse } from "./inUse.js";

/** The binding roles whose sensor raises the low-water alerts. */
const LEVEL_ROLES = ["level_low", "level_critical"] as const;
export type LevelRole = (typeof LEVEL_ROLES)[number];
export const isLevelRole = (x: string | null): x is LevelRole =>
  (LEVEL_ROLES as readonly (string | null)[]).includes(x);

/**
 * How far back signals count. Just under the 30 days raw values are kept, so a fault event (kept for good) never
 * outlives the good value that ended it.
 */
const LOOK_BACK_MS = 29 * 86_400_000;

/** `since`: the first fault after the last good signal. "unknown": it said neither lately. */
export type LevelSignal = { state: "ok" } | { state: "fault"; since: Date } | { state: "unknown" };

/**
 * What a level sensor last said about itself: a stored `ok` or `fault` value, or the node's `fault` /
 * `fault_cleared` event for it. Read from the database, as a level sensor may not repeat itself after a server
 * restart. A fault with the same time as a good signal counts as a fault: better one warning too many than low water
 * missed.
 */
export async function levelSignal(db: Executor, nodeId: string, entityId: string, now: Date): Promise<LevelSignal> {
  const from = sql`${new Date(now.getTime() - LOOK_BACK_MS).toISOString()}::timestamptz`;
  const [row] = (await db.execute(sql`
    WITH good AS (
      SELECT greatest(
        (SELECT max(time) FROM sample WHERE node_id = ${nodeId} AND entity_id = ${entityId} AND time > ${from}
           AND quality = 'ok' AND value IS NOT NULL),
        (SELECT max(time) FROM node_event WHERE node_id = ${nodeId} AND entity_id = ${entityId} AND time > ${from}
           AND type = 'fault_cleared')) AS at)
    SELECT good.at AS good_at, least(
      (SELECT min(time) FROM sample WHERE node_id = ${nodeId} AND entity_id = ${entityId}
         AND time >= coalesce(good.at, ${from}) AND quality = 'fault'),
      (SELECT min(time) FROM node_event WHERE node_id = ${nodeId} AND entity_id = ${entityId}
         AND time >= coalesce(good.at, ${from}) AND type = 'fault')) AS fault_since
    FROM good`)) as unknown as { good_at: string | Date | null; fault_since: string | Date | null }[];
  if (row?.fault_since) return { state: "fault", since: new Date(row.fault_since) };
  return { state: row?.good_at ? "ok" : "unknown" };
}

/**
 * Whether this sensor last read water above its mark and then faulted, before the value it sent at `at`. If that
 * value is low, the water went down again: an alert the fault held open says something new.
 */
export async function wasUpBeforeFault(db: Executor, nodeId: string, entityId: string, at: Date): Promise<boolean> {
  const to = sql`${at.toISOString()}::timestamptz`;
  const from = sql`${new Date(at.getTime() - LOOK_BACK_MS).toISOString()}::timestamptz`;
  const [row] = (await db.execute(sql`
    WITH prev AS (
      SELECT time, value FROM sample WHERE node_id = ${nodeId} AND entity_id = ${entityId}
        AND time > ${from} AND time < ${to} AND quality = 'ok' AND value IS NOT NULL
      ORDER BY time DESC LIMIT 1)
    SELECT prev.value <> 0 AND (
      EXISTS (SELECT 1 FROM sample WHERE node_id = ${nodeId} AND entity_id = ${entityId}
        AND time >= prev.time AND time <= ${to} AND quality = 'fault')
      OR EXISTS (SELECT 1 FROM node_event WHERE node_id = ${nodeId} AND entity_id = ${entityId}
        AND time >= prev.time AND time <= ${to} AND type = 'fault')) AS up
    FROM prev`)) as unknown as { up: boolean }[];
  return row?.up ?? false;
}

/**
 * The level sensors of these nodes that watch water in use: the same rule as the low-water alerts, so a retired
 * system's sensor counts only while another system uses its reservoir. A pot's float is care, not safety (WS-DET-04).
 */
export async function boundLevels(db: Executor, nodeIds: string[]): Promise<{ nodeId: string; entityId: string }[]> {
  if (!nodeIds.length) return [];
  const list = (xs: readonly string[]) =>
    sql.join(
      xs.map((x) => sql`${x}`),
      sql`, `,
    );
  const rows = (await db.execute(sql`
    SELECT b.node_id, b.entity_id, b.target_type, b.target_id
    FROM binding b JOIN entity e ON e.node_id = b.node_id AND e.entity_id = b.entity_id
    WHERE b.valid_to IS NULL AND e.gone_at IS NULL AND b.entity_id <> 'level_pot'
      AND b.target_type IN ('system', 'reservoir') AND b.role IN (${list(LEVEL_ROLES)})
      AND b.node_id IN (${list(nodeIds)})`)) as unknown as {
    node_id: string;
    entity_id: string;
    target_type: "system" | "reservoir";
    target_id: string;
  }[];
  const out: { nodeId: string; entityId: string }[] = [];
  for (const r of rows)
    if (await inUse(db, r.target_type, r.target_id)) out.push({ nodeId: r.node_id, entityId: r.entity_id });
  return out;
}
