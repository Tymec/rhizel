import { rm } from "node:fs/promises";
import { join } from "node:path";
import type { PhotoOwnerType } from "@hydrocore/shared";
import { and, eq, inArray } from "drizzle-orm";
import { photo } from "../db/schema.js";
import type { Executor } from "../places/service.js";

/** Deletes the rows of every photo owned by these owners. Returns their files, to remove once the transaction commits. */
export async function deleteOwnedPhotos(
  tx: Executor,
  ownerType: PhotoOwnerType,
  ownerIds: string[],
): Promise<string[]> {
  if (!ownerIds.length) return [];
  const rows = await tx
    .delete(photo)
    .where(and(eq(photo.ownerType, ownerType), inArray(photo.ownerId, ownerIds)))
    .returning({ file: photo.file, thumb: photo.thumb });
  return rows.flatMap((r) => [r.file, r.thumb]);
}

export async function removePhotoFiles(root: string, files: string[]): Promise<void> {
  await Promise.all(files.map((f) => rm(join(root, f), { force: true })));
}
