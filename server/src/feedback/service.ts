import type { Feedback, FeedbackCategory, FeedbackContext, FeedbackPatchSchema, FeedbackStatus } from "@rhizel/shared";
import { desc, eq, sql } from "drizzle-orm";
import type { z } from "zod";
import { clockNow } from "../clock.js";
import type { Executor } from "../db/client.js";
import { feedback } from "../db/schema.js";
import { NotFoundError } from "../errors.js";

export type FeedbackPatch = z.infer<typeof FeedbackPatchSchema>;
type Row = typeof feedback.$inferSelect;

export const feedbackView = (r: Row): Feedback => ({
  id: r.id,
  category: r.category as FeedbackCategory,
  note: r.note,
  status: r.status as FeedbackStatus,
  fixed_note: r.fixedNote,
  fixed_at: r.fixedAt?.toISOString() ?? null,
  created_at: r.createdAt.toISOString(),
  updated_at: r.updatedAt.toISOString(),
  context: r.context as FeedbackContext,
  image_url: r.image ? `/api/feedback/${r.id}/image` : null,
  thumb_url: r.thumb ? `/api/feedback/${r.id}/image?size=thumb` : null,
  width: r.width,
  height: r.height,
});

/** Open items first, then fixed; newest first within each. */
export async function listFeedback(db: Executor, q: { status?: FeedbackStatus }): Promise<Feedback[]> {
  const rows = await db
    .select()
    .from(feedback)
    .where(q.status ? eq(feedback.status, q.status) : undefined)
    .orderBy(sql`${feedback.status} = 'open' desc`, desc(feedback.createdAt));
  return rows.map(feedbackView);
}

async function find(db: Executor, id: string) {
  const [row] = await db.select().from(feedback).where(eq(feedback.id, id));
  if (!row) throw new NotFoundError("No such feedback");
  return row;
}

export async function getFeedback(db: Executor, id: string): Promise<Feedback> {
  return feedbackView(await find(db, id));
}

export async function patchFeedback(db: Executor, id: string, p: FeedbackPatch): Promise<Feedback> {
  const now = clockNow();
  const [row] = await db
    .update(feedback)
    .set(
      p.status === "fixed"
        ? { status: "fixed", fixedNote: p.fixed_note, fixedAt: now, updatedAt: now }
        : { status: "open", fixedNote: null, fixedAt: null, updatedAt: now },
    )
    .where(eq(feedback.id, id))
    .returning();
  if (!row) throw new NotFoundError("No such feedback");
  return feedbackView(row);
}

/** The stored file's path under the photo folder, or null when the item has no image. */
export async function feedbackFile(db: Executor, id: string, size: "full" | "thumb"): Promise<string | null> {
  const row = await find(db, id);
  return (size === "full" ? row.image : row.thumb) ?? null;
}
