import { createReadStream } from "node:fs";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import multipart from "@fastify/multipart";
import { type Photo, PHOTO_LIMITS, PHOTO_OWNER_TYPES, type PhotoOwnerType, PhotoPatchSchema, PhotoQuerySchema } from "@hydrocore/shared";
import { and, desc, eq, isNull } from "drizzle-orm";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import type { Db } from "../db/client.js";
import { healthIssue, journalEntry, photo, plant, seedBatch, system, vessel } from "../db/schema.js";
import { HttpError, NotFoundError } from "../errors.js";
import { PHOTO_MESSAGES, processImage } from "./process.js";

const IdParams = z.object({ id: z.uuid() });
const invalid = (message: string) => new HttpError(400, "invalid_input", message);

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
      .object({ owner_type: z.enum(PHOTO_OWNER_TYPES), owner_id: z.uuid(), caption: z.string().trim().max(500).optional() })
      .safeParse(fields);
    if (!parsed.success) throw new HttpError(400, "invalid_input", "Say what the photo belongs to", parsed.error.issues);
    if (!data || data.length === 0) throw invalid("Choose a photo");
    const { owner_type, owner_id, caption } = parsed.data;
    if (!(await ownerExists(db, owner_type, owner_id))) throw invalid("That photo's owner doesn't exist");

    const img = await processImage(data);
    const id = crypto.randomUUID();
    const now = new Date();
    const dir = `${now.getUTCFullYear()}/${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
    const file = `${dir}/${id}.jpg`;
    const thumb = `${dir}/${id}.thumb.jpg`;
    await writeAtomic(join(root, file), img.full);
    await writeAtomic(join(root, thumb), img.thumb);
    try {
      const [row] = await db
        .insert(photo)
        .values({ id, ownerType: owner_type, ownerId: owner_id, takenAt: img.taken_at ?? now, file, thumb, width: img.width, height: img.height, caption: caption || null })
        .returning();
      return reply.code(201).send(photoView(row!));
    } catch (err) {
      await rm(join(root, file), { force: true });
      await rm(join(root, thumb), { force: true });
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
    const [row] = await db
      .update(photo)
      .set({ caption: req.body.caption || null })
      .where(eq(photo.id, req.params.id))
      .returning();
    if (!row) throw new NotFoundError("No such photo");
    return photoView(row);
  });

  app.delete("/api/photos/:id", { schema: { params: IdParams } }, async (req, reply) => {
    const [row] = await db.delete(photo).where(eq(photo.id, req.params.id)).returning();
    if (!row) throw new NotFoundError("No such photo");
    await rm(join(root, row.file), { force: true });
    await rm(join(root, row.thumb), { force: true });
    return reply.code(204).send();
  });
};
