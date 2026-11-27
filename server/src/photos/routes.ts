import { createReadStream } from "node:fs";
import { mkdir, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import multipart from "@fastify/multipart";
import {
  PHOTO_LIMITS,
  PHOTO_OWNER_TYPES,
  type Photo,
  type PhotoOwnerType,
  PhotoPatchSchema,
  PhotoQuerySchema,
} from "@rhizel/shared";
import { and, desc, eq, isNull } from "drizzle-orm";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { changes, placeOf, record } from "../activity/record.js";
import { scopeTarget } from "../care/logs.js";
import { purchaseTarget } from "../costs/purchases.js";
import type { Db, Executor, Tx } from "../db/client.js";
import {
  healthIssue,
  journalEntry,
  photo,
  plant,
  purchase,
  seedBatch,
  seedPacket,
  system,
  vessel,
} from "../db/schema.js";
import { HttpError, invalid, NotFoundError } from "../errors.js";
import { withIdempotency } from "../offline/idempotency.js";
import { plantTarget } from "../plants/logs.js";
import { PHOTO_MESSAGES, processImage } from "./process.js";
import { removePhotoFiles } from "./store.js";

const IdParams = z.object({ id: z.uuid() });

type PhotoRow = typeof photo.$inferSelect;
const photoView = (r: PhotoRow): Photo => ({
  id: r.id,
  owner_type: r.ownerType as PhotoOwnerType,
  owner_id: r.ownerId,
  taken_at: r.takenAt.toISOString(),
  caption: r.caption,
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
} as const satisfies Record<PhotoOwnerType, unknown>;

async function ownerExists(db: Db, type: PhotoOwnerType, id: string): Promise<boolean> {
  const table = OWNER_TABLES[type];
  const where = type === "journal" ? and(eq(journalEntry.id, id), isNull(journalEntry.deletedAt)) : eq(table.id, id);
  const [row] = await db.select({ id: table.id }).from(table).where(where);
  return !!row;
}

async function writeAtomic(path: string, data: Buffer) {
  await mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  await writeFile(tmp, data);
  await rename(tmp, path);
}

/** What a photo belongs to, as an activity target: journal and health photos count for their plant. */
async function ownerTarget(tx: Executor, type: PhotoOwnerType, id: string) {
  if (type === "plant") return plantTarget(tx, id);
  if (type === "journal" || type === "health_issue") {
    const t = type === "journal" ? journalEntry : healthIssue;
    const [r] = await tx.select({ plantId: t.plantId }).from(t).where(eq(t.id, id));
    return r ? plantTarget(tx, r.plantId) : { target: undefined, placeId: null };
  }
  if (type === "purchase") return { ...(await purchaseTarget(tx, id)), placeId: null };
  if (type === "system" || type === "vessel") return scopeTarget(tx, { type, id });
  return { target: { type: "batch", id, label: "Seed batch" }, placeId: await placeOf(tx, { type: "batch", id }) };
}

export const photoRoutes: FastifyPluginAsyncZod = async (app) => {
  const { db } = app;
  const root = app.config.photoDir;

  await app.register(multipart, { limits: { fileSize: PHOTO_LIMITS.maxBytes, files: 1, fields: 5 } });

  app.post("/api/photos", async (req, reply) => {
    if (!req.isMultipart()) throw invalid("Send the photo as multipart/form-data");
    const fields: Record<string, string> = {};
    let data: Buffer | null = null;
    try {
      for await (const part of req.parts()) {
        if (part.type === "file") data = await part.toBuffer();
        else fields[part.fieldname] = String(part.value);
      }
    } catch (err) {
      if ((err as { code?: string }).code === "FST_REQ_FILE_TOO_LARGE") throw invalid(PHOTO_MESSAGES.tooBig);
      throw err;
    }

    const parsed = z
      .object({
        owner_type: z.enum(PHOTO_OWNER_TYPES),
        owner_id: z.uuid(),
        caption: z.string().trim().max(500).optional(),
        /** When it was taken, for a photo queued offline; the file's own date wins. */
        taken_at: z.iso.datetime({ offset: true }).optional(),
      })
      .safeParse(fields);
    if (!parsed.success)
      throw new HttpError(400, "invalid_input", "Say what the photo belongs to", parsed.error.issues);
    if (!data || data.length === 0) throw invalid("Choose a photo");
    const bytes: Buffer = data;
    const { owner_type, owner_id, caption, taken_at } = parsed.data;
    // Outside the transaction: resizing can take a moment and shouldn't hold a connection and the key's lock.
    // (A resend that gets the stored answer resizes for nothing; that's rare.)
    const img = await processImage(bytes);

    // The files are written inside the idempotent part, so a resend that gets the stored answer makes none. If the
    // outer transaction fails after they're written (storing the key), they go too.
    const written: string[] = [];
    try {
      return await withIdempotency(db, req, reply, 201, (ex) => addPhoto(ex, written), { at: taken_at });
    } catch (err) {
      await removePhotoFiles(root, written);
      throw err;
    }
    async function addPhoto(ex: Db | Tx, written: string[]) {
      // Inside: a resend whose owner is gone by now still gets the stored answer.
      if (!(await ownerExists(ex, owner_type, owner_id))) throw invalid("That photo's owner doesn't exist");
      const id = crypto.randomUUID();
      const now = new Date();
      const dir = `${now.getUTCFullYear()}/${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
      const file = `${dir}/${id}.jpg`;
      const thumb = `${dir}/${id}.thumb.jpg`;
      written.push(file, thumb);
      await writeAtomic(join(root, file), img.full);
      await writeAtomic(join(root, thumb), img.thumb);
      try {
        const row = await ex.transaction(async (tx) => {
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
  });

  app.get("/api/photos", { schema: { querystring: PhotoQuerySchema } }, async (req) => {
    const rows = await db
      .select()
      .from(photo)
      .where(and(eq(photo.ownerType, req.query.owner_type), eq(photo.ownerId, req.query.owner_id)))
      .orderBy(desc(photo.takenAt), desc(photo.createdAt));
    return rows.map(photoView);
  });

  const find = async (id: string) => {
    const [row] = await db.select().from(photo).where(eq(photo.id, id));
    if (!row) throw new NotFoundError("No such photo");
    return row;
  };

  for (const size of ["full", "thumb"] as const) {
    app.get(`/api/photos/:id/${size}`, { schema: { params: IdParams } }, async (req, reply) => {
      const row = await find(req.params.id);
      return reply
        .header("content-type", "image/jpeg")
        .header("cache-control", "private, max-age=31536000, immutable")
        .send(createReadStream(join(root, size === "full" ? row.file : row.thumb)));
    });
  }

  app.patch("/api/photos/:id", { schema: { params: IdParams, body: PhotoPatchSchema } }, async (req) => {
    return db.transaction(async (tx) => {
      const [old] = await tx.select().from(photo).where(eq(photo.id, req.params.id)).for("update");
      if (!old) throw new NotFoundError("No such photo");
      const [row] = await tx
        .update(photo)
        .set({ caption: req.body.caption || null })
        .where(eq(photo.id, old.id))
        .returning();
      const diff = changes(old, row!, ["caption"]);
      if (diff)
        await record(tx, {
          action: "photo.update",
          ...(await ownerTarget(tx, old.ownerType as PhotoOwnerType, old.ownerId)),
          entry: { type: "photo", id: old.id },
          data: { changes: diff },
        });
      return photoView(row!);
    });
  });

  app.delete("/api/photos/:id", { schema: { params: IdParams } }, async (req, reply) => {
    const row = await db.transaction(async (tx) => {
      const [row] = await tx.delete(photo).where(eq(photo.id, req.params.id)).returning();
      if (!row) throw new NotFoundError("No such photo");
      await record(tx, {
        action: "photo.delete",
        ...(await ownerTarget(tx, row.ownerType as PhotoOwnerType, row.ownerId)),
        entry: { type: "photo", id: row.id },
        data: { caption: row.caption },
      });
      return row;
    });
    await removePhotoFiles(root, [row.file, row.thumb]);
    return reply.code(204).send();
  });
};
