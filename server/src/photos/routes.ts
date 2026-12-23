import { createReadStream } from "node:fs";
import { join } from "node:path";
import multipart from "@fastify/multipart";
import {
  GalleryQuerySchema,
  isPhotoOwnerId,
  PHOTO_LIMITS,
  PHOTO_OWNER_ID_MESSAGE,
  PHOTO_OWNER_TYPES,
  type PhotoOwnerType,
  PhotoPatchSchema,
  PhotoQuerySchema,
} from "@rhizel/shared";
import { and, desc, eq } from "drizzle-orm";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { changes, record } from "../activity/record.js";
import { photo } from "../db/schema.js";
import { HttpError, invalid, NotFoundError } from "../errors.js";
import { withIdempotency } from "../offline/idempotency.js";
import { galleryOwners, listGallery } from "./gallery.js";
import { PHOTO_MESSAGES, processImage } from "./process.js";
import { ownerTarget, photoView, storePhoto } from "./service.js";
import { removePhotoFiles } from "./store.js";

const IdParams = z.object({ id: z.uuid() });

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
        owner_id: z.string().max(100),
        caption: z.string().trim().max(500).optional(),
        /** When it was taken, for a photo queued offline; the file's own date wins. */
        taken_at: z.iso.datetime({ offset: true }).optional(),
      })
      .refine((f) => isPhotoOwnerId(f.owner_type, f.owner_id), { path: ["owner_id"], message: PHOTO_OWNER_ID_MESSAGE })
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
      return await withIdempotency(
        db,
        req,
        reply,
        201,
        (ex) => storePhoto(ex, root, img, { owner_type, owner_id, caption, taken_at }, written),
        { at: taken_at },
      );
    } catch (err) {
      await removePhotoFiles(root, written);
      throw err;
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

  app.get("/api/gallery", { schema: { querystring: GalleryQuerySchema } }, (req) =>
    listGallery(db, app.config, req.query),
  );
  app.get("/api/gallery/owners", () => galleryOwners(db));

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
