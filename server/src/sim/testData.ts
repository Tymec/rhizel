import { type SQL, type SQLWrapper, sql } from "drizzle-orm";
import type { Executor } from "../db/client.js";

/*
 * Which nodes' data is test data (design §7). A simulated node's data is, unless the node is attached (an open
 * binding, directly or through a reservoir) to a normal system, which only the development flag
 * RHIZEL_DEV_SIM_NODES allows (docs/dev/simulated-nodes.md). Then its data is real data on that system: it is
 * exported and backed up (without the simulator's login), its alerts notify and reach the digest. Without the flag
 * a simulated node can only be on test systems, so this is exactly "the node is simulated".
 *
 * This only sorts data. It never changes what any node is sent: no interlock, cap or safety rule reads it.
 */

/** The node (an id column or value) is attached to a system that isn't a test system. */
export const onNormalSystem = (nodeId: SQLWrapper): SQL => sql`EXISTS (
  SELECT 1 FROM binding nb
  LEFT JOIN reservoir nr ON nb.target_type = 'reservoir' AND nr.id = nb.target_id
  JOIN system ns ON ns.id = CASE WHEN nb.target_type = 'system' THEN nb.target_id ELSE nr.system_id END
  WHERE nb.node_id = ${nodeId} AND nb.valid_to IS NULL AND NOT ns.is_test)`;

/** `n` (a node table alias) holds test data. */
export const testNodeSql = (n: string): SQL =>
  sql`(${sql.raw(n)}.simulated AND NOT ${onNormalSystem(sql.raw(`${n}.id`))})`;

/** Ids of the nodes whose data is test data. */
export const testNodeIds: SQL = sql`SELECT tn.id FROM node tn WHERE ${testNodeSql("tn")}`;

/** Whether one node's data is test data. */
export async function isTestNode(db: Executor, id: string): Promise<boolean> {
  const rows = (await db.execute(
    sql`SELECT 1 FROM node n WHERE n.id = ${id} AND ${testNodeSql("n")}`,
  )) as unknown as unknown[];
  return rows.length > 0;
}
