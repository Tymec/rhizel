import { join } from "node:path";
import type { Photo, PhotoOwnerType } from "@rhizel/shared";
import { and, eq, isNull, ne } from "drizzle-orm";
import { placeOf, record } from "../activity/record.js";
import { scopeTarget } from "../care/logs.js";
import { clockNow } from "../clock.js";
import { purchaseTarget } from "../costs/purchases.js";
import type { Db, Executor, Tx } from "../db/client.js";
import {
  equipment,
  guide,
  healthIssue,
  journalEntry,
  node,
  photo,
  plant,
  product,
  purchase,
  seedBatch,
  seedPacket,
  system,
  vessel,
} from "../db/schema.js";
import { invalid } from "../errors.js";
import { guidePlace } from "../guides/place.js";
import { nodeRef } from "../nodes/service.js";
import { noteTarget, plantTarget } from "../plants/logs.js";
import type { ProcessedImage } from "./process.js";
import { removePhotoFiles, writeAtomic } from "./store.js";

type PhotoRow = typeof photo.$inferSelect;
export const photoView = (r: PhotoRow): Photo => ({
  id: r.id,
  owner_type: r.ownerType as PhotoOwnerType,
  owner_id: r.ownerId,
  taken_at: r.takenAt.toISOString(),
  caption: r.caption,
  moved_from: r.movedFrom,
  width: r.width ?? 0,
  height: r.height ?? 0,
  full_url: `/api/photos/${r.id}/full`,
  thumb_url: `/api/photos/${r.id}/thumb`,
});

const OWNER_TABLES = {
  plant: plant,
  system: system,
  vessel: vessel,
  batch: seedBatch,
  journal: journalEntry,
  health_issue: healthIssue,
  packet: seedPacket,
  purchase: purchase,
  equipment: equipment,
  node: node,
  product: product,
  guide: guide,
} as const satisfies Record<PhotoOwnerType, unknown>;

/**
 * Whether the owner is there. With `lock`, the row stays share-locked until the caller's transaction ends: a request
 * removing the owner at the same moment (a plant put back in its batch) waits for the photo, or the photo waits for
 * it and then finds the owner gone, instead of leaving a photo that points at nothing. A removed node keeps its photos but takes no new ones, so it counts as gone.
 */
export async function ownerExists(db: Executor, type: PhotoOwnerType, id: string, lock = false): Promise<boolean> {
  const table = OWNER_TABLES[type];
  const where =
    type === "journal"
      ? and(eq(journalEntry.id, id), isNull(journalEntry.deletedAt))
      : type === "node"
        ? and(eq(node.id, id), ne(node.status, "removed"))
        : eq(table.id, id);
  const query = db.select({ id: table.id }).from(table).where(where);
  const [row] = await (lock ? query.for("share") : query);
  return !!row;
}

/** What a photo belongs to, as an activity target: journal and health photos count for their plant. */
export async function ownerTarget(tx: Executor, type: PhotoOwnerType, id: string) {
  if (type === "plant") return plantTarget(tx, id);
  if (type === "journal") {
    const [r] = await tx
      .select({ plantId: journalEntry.plantId, batchId: journalEntry.batchId })
      .from(journalEntry)
      .where(eq(journalEntry.id, id));
    if (r?.batchId) return noteTarget(tx, { batchId: r.batchId });
    return r?.plantId ? plantTarget(tx, r.plantId) : { target: undefined, placeId: null };
  }
  if (type === "health_issue") {
    const [r] = await tx.select({ plantId: healthIssue.plantId }).from(healthIssue).where(eq(healthIssue.id, id));
    return r ? plantTarget(tx, r.plantId) : { target: undefined, placeId: null };
  }
  if (type === "node") {
    const [r] = await tx.select({ id: node.id, name: node.name }).from(node).where(eq(node.id, id));
    return { target: r ? nodeRef(r) : undefined, placeId: null };
  }
  if (type === "product") {
    const [r] = await tx.select({ name: product.name }).from(product).where(eq(product.id, id));
    return { target: r ? { type: "product", id, label: r.name } : undefined, placeId: null };
  }
  if (type === "guide") {
    const [r] = await tx.select().from(guide).where(eq(guide.id, id));
    if (!r) return { target: undefined, placeId: null };
    return {
      target: { type: "guide", id: r.id, label: r.title },
      placeId: await guidePlace(tx, { type: r.targetType, id: r.targetId }),
    };
  }
  if (type === "purchase") return { ...(await purchaseTarget(tx, id)), placeId: null };
  if (type === "system" || type === "vessel" || type === "equipment") return scopeTarget(tx, { type, id });
  return { target: { type: "batch", id, label: "Seed batch" }, placeId: await placeOf(tx, { type: "batch", id }) };
}

export type PhotoInput = { owner_type: PhotoOwnerType; owner_id: string; caption?: string; taken_at?: string };

/**
 * Saves a processed photo for its owner, as the app's upload does: the files, the row and its Activity entry.
 * `written` collects the files made, so a caller whose outer transaction fails can remove them.
 */
export async function storePhoto(
  ex: Db | Tx,
  root: string,
  img: ProcessedImage,
  { owner_type, owner_id, caption, taken_at }: PhotoInput,
  written: string[] = [],
): Promise<Photo> {
  // Checked first so a photo for nothing writes no files; the locked check below is the one that holds.
  if (!(await ownerExists(ex, owner_type, owner_id))) throw invalid("That photo's owner doesn't exist");
  const id = crypto.randomUUID();
  const now = clockNow();
  const dir = `${now.getUTCFullYear()}/${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
  const file = `${dir}/${id}.jpg`;
  const thumb = `${dir}/${id}.thumb.jpg`;
  written.push(file, thumb);
  try {
    await writeAtomic(join(root, file), img.full);
    await writeAtomic(join(root, thumb), img.thumb);
    const row = await ex.transaction(async (tx) => {
      // Checked and locked in the same transaction as the insert, so the owner can't go in between.
      if (!(await ownerExists(tx, owner_type, owner_id, true))) throw invalid("That photo's owner doesn't exist");
      const [row] = await tx
        .insert(photo)
        .values({
          id,
          ownerType: owner_type,
          ownerId: owner_id,
          takenAt: img.taken_at ?? (taken_at && new Date(taken_at) < now ? new Date(taken_at) : now),
          file,
          thumb,
          width: img.width,
          height: img.height,
          caption: caption || null,
        })
        .returning();
      await record(tx, {
        action: "photo.add",
        ...(await ownerTarget(tx, owner_type, owner_id)),
        entry: { type: "photo", id },
        data: { owner_type, caption: caption || null },
      });
      return row!;
    });
    return photoView(row);
  } catch (err) {
    await removePhotoFiles(root, [file, thumb]);
    throw err;
  }
}
