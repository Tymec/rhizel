import { and, desc, eq, isNull } from "drizzle-orm";
import type { Executor } from "../db/client.js";
import { activity } from "../db/schema.js";

export type ActivityRow = typeof activity.$inferSelect;

/** The newest entry of this action about the target that isn't undone; what a direct undo (a toast's) takes back. */
export async function newestEntry(tx: Executor, action: string, targetId: string): Promise<ActivityRow | null> {
  const [row] = await tx
    .select()
    .from(activity)
    .where(and(eq(activity.action, action), eq(activity.targetId, targetId), isNull(activity.undoneBy)))
    .orderBy(desc(activity.time), desc(activity.id))
    .limit(1);
  return row ?? null;
}

/** Marks an entry undone by another. False when it already was: an entry is undone once. */
export async function markUndone(tx: Executor, id: string, by: string): Promise<boolean> {
  const rows = await tx
    .update(activity)
    .set({ undoneBy: by })
    .where(and(eq(activity.id, id), isNull(activity.undoneBy)))
    .returning({ id: activity.id });
  return rows.length > 0;
}

/** In an undo entry's `data`: which entry it took back. */
export const undoesRef = (row: ActivityRow | null) => (row ? { undoes: { id: row.id, action: row.action } } : {});
