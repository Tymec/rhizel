import { sql } from "drizzle-orm";
import type { Executor } from "../db/client.js";
import { liveness } from "./liveness.js";

/** Systems whose water level a node is watching now: their timed top-up steps aside (design §2). */
export async function levelWatched(db: Executor, now: Date): Promise<Set<string>> {
  const rows = (await db.execute(sql`
    SELECT CASE WHEN b.target_type = 'system' THEN b.target_id ELSE r.system_id END AS system_id,
      n.power, n.conn, n.conn_at, n.next_wake_at, n.last_seen_at, n.report_s
    FROM binding b JOIN node n ON n.id = b.node_id
    LEFT JOIN reservoir r ON b.target_type = 'reservoir' AND r.id = b.target_id
    WHERE b.valid_to IS NULL AND b.role = 'level_low' AND n.removed_at IS NULL`)) as unknown as {
    system_id: string | null;
    power: "usb" | "battery";
    conn: "online" | "offline" | "asleep" | "unknown";
    conn_at: string | null;
    next_wake_at: string | null;
    last_seen_at: string | null;
    report_s: number | null;
  }[];
  const out = new Set<string>();
  for (const r of rows) {
    if (!r.system_id) continue;
    const l = liveness(
      {
        power: r.power,
        conn: r.conn,
        connAt: r.conn_at ? new Date(r.conn_at) : null,
        nextWakeAt: r.next_wake_at ? new Date(r.next_wake_at) : null,
        lastSeenAt: r.last_seen_at ? new Date(r.last_seen_at) : null,
        reportS: r.report_s,
      },
      now,
    );
    if (l === "online" || l === "asleep" || l === "late") out.add(r.system_id);
  }
  return out;
}
