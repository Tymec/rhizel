import { eq, sql } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { node } from "../db/schema.js";

export type IngestLog = { warn(obj: object, msg: string): void; debug(obj: object, msg: string): void };

const lastLogged = new Map<string, number>();

/** A message the node got wrong: counted on its page (firmware debugging) and logged at most once a minute. */
export async function recordBad(db: Db, nodeId: string, topic: string, error: string, now: Date, log: IngestLog) {
  await db
    .update(node)
    .set({ badCount: sql`${node.badCount} + 1`, badLast: { at: now.toISOString(), topic, error } })
    .where(eq(node.id, nodeId));
  const last = lastLogged.get(nodeId) ?? 0;
  if (now.getTime() - last >= 60_000) {
    lastLogged.set(nodeId, now.getTime());
    log.warn({ node: nodeId, topic, error }, "invalid MQTT message");
  }
}
