import type { TimelineEvent } from "@rhizel/shared";
import { sql } from "drizzle-orm";
import type { Executor } from "../db/client.js";

/** What a grower wants in a system's history from its nodes (design §6): not every reading, and not boot noise. */
const SHOWN = ["came_online", "went_offline", "config_applied", "config_rejected"];

/**
 * Node events while the node was attached to this system, plus attaching and detaching (from the activity log).
 */
export async function nodeTimeline(db: Executor, systemId: string): Promise<TimelineEvent[]> {
  const events = (await db.execute(sql`
    SELECT DISTINCT ON (e.id) e.id, e.time, e.type, e.node_id, coalesce(n.name, n.id) AS node_name
    FROM node_event e
    JOIN node n ON n.id = e.node_id
    JOIN binding b ON b.node_id = e.node_id AND e.time >= b.valid_from AND (b.valid_to IS NULL OR e.time < b.valid_to)
    WHERE e.type IN ${SHOWN} AND (
      (b.target_type = 'system' AND b.target_id = ${systemId})
      OR (b.target_type = 'reservoir' AND b.target_id IN (SELECT id FROM reservoir WHERE system_id = ${systemId}))
    )`)) as unknown as { id: string; time: string; type: string; node_id: string; node_name: string }[];
  const attaches = (await db.execute(sql`
    SELECT id, time, action, target_id, target_label FROM activity
    WHERE action IN ('node.attach', 'node.detach') AND data->'system'->>'id' = ${systemId}`)) as unknown as {
    id: string;
    time: string;
    action: string;
    target_id: string;
    target_label: string;
  }[];
  return [
    ...events.map((e) => ({
      id: `node_event:${e.id}`,
      time: new Date(e.time).toISOString(),
      kind: "node_event" as const,
      data: { type: e.type, node_id: e.node_id, node_name: e.node_name },
    })),
    ...attaches.map((a) => ({
      id: `node_event:${a.id}`,
      time: new Date(a.time).toISOString(),
      kind: "node_event" as const,
      data: {
        type: a.action === "node.attach" ? "attached" : "detached",
        node_id: a.target_id,
        node_name: a.target_label,
      },
    })),
  ];
}
