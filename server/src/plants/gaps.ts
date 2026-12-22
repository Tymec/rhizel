import { and, asc, eq, type SQL } from "drizzle-orm";
import type { Executor } from "../db/client.js";
import { activity } from "../db/schema.js";

/** A stretch a plant was ended before being brought back later (an exact undo leaves none). */
export type EndedGap = { plantId: string; from: Date; to: Date; status: string; reason: string | null };

/** The plant row only holds its current end, so earlier ones are read from the bring back activity entries. */
export async function endedGaps(db: Executor, plantId?: string): Promise<EndedGap[]> {
  const filters: SQL[] = [eq(activity.targetType, "plant"), eq(activity.action, "plant.bring_back")];
  if (plantId) filters.push(eq(activity.targetId, plantId));
  const rows = await db
    .select({ plantId: activity.targetId, data: activity.data })
    .from(activity)
    .where(and(...filters))
    .orderBy(asc(activity.time));
  return rows.flatMap((r) => {
    const d = r.data as { undo?: boolean; ended_at?: string; at?: string; reason?: string | null; status?: string };
    if (d.undo || !d.ended_at || !d.at) return [];
    return [
      {
        plantId: r.plantId!,
        from: new Date(d.ended_at),
        to: new Date(d.at),
        status: d.status ?? "",
        reason: d.reason ?? null,
      },
    ];
  });
}
