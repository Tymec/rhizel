import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { PhotoOwnerType } from "@rhizel/shared";
import { and, eq, inArray } from "drizzle-orm";
import type { Executor } from "../db/client.js";
import { photo } from "../db/schema.js";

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

export async function writeAtomic(path: string, data: Buffer): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  await writeFile(tmp, data);
  await rename(tmp, path);
}

export async function removePhotoFiles(root: string, files: string[]): Promise<void> {
  await Promise.all(files.map((f) => rm(join(root, f), { force: true })));
}
