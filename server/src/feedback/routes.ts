import { createReadStream } from "node:fs";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import multipart from "@fastify/multipart";
import { FEEDBACK_LIMITS, FeedbackInputSchema, FeedbackPatchSchema, FeedbackQuerySchema } from "@rhizel/shared";
import { eq } from "drizzle-orm";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { feedback } from "../db/schema.js";
import { HttpError, NotFoundError } from "../errors.js";
import { getSettings } from "../settings/service.js";
import { FEEDBACK_IMAGE_MESSAGES, processScreenshot } from "./image.js";
import { feedbackFile, feedbackView, getFeedback, listFeedback, patchFeedback } from "./service.js";

const IdParams = z.object({ id: z.uuid() });
const invalid = (message: string, details?: unknown) => new HttpError(400, "invalid_input", message, details);

async function writeAtomic(path: string, data: Buffer) {
  await mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  await writeFile(tmp, data);
  await rename(tmp, path);
}

/** Developer feedback: notes about the app itself, with a screenshot. Writing needs developer mode; reading doesn't. */
export const feedbackRoutes: FastifyPluginAsyncZod = async (app) => {
  const { db } = app;
  const root = app.config.photoDir;

  await app.register(multipart, { limits: { fileSize: FEEDBACK_LIMITS.maxBytes, files: 1, fields: 2 } });

  app.post("/api/feedback", async (req, reply) => {
    if (!(await getSettings(db, app.config)).developer_mode)
      throw new HttpError(403, "forbidden", "Developer mode is off");
    if (!req.isMultipart()) throw invalid("Send the note as multipart/form-data");
    let json: string | null = null;
    let bytes: Buffer | null = null;
    try {
      for await (const part of req.parts()) {
        if (part.type === "file") bytes = await part.toBuffer();
        else if (part.fieldname === "data") json = String(part.value);
      }
    } catch (err) {
      if ((err as { code?: string }).code === "FST_REQ_FILE_TOO_LARGE") throw invalid(FEEDBACK_IMAGE_MESSAGES.tooBig);
      throw err;
    }
    let raw: unknown;
    try {
      raw = JSON.parse(json ?? "");
    } catch {
      throw invalid("Send the note as JSON in the data field");
    }
    const parsed = FeedbackInputSchema.safeParse(raw);
    if (!parsed.success) throw invalid("That note isn't valid", parsed.error.issues);
    const shot = bytes && bytes.length > 0 ? await processScreenshot(bytes) : null;

    const id = crypto.randomUUID();
    const image = shot ? `feedback/${id}.png` : null;
    const thumb = shot ? `feedback/${id}.thumb.webp` : null;
    try {
      if (shot && image && thumb) {
        await writeAtomic(join(root, image), shot.png);
        await writeAtomic(join(root, thumb), shot.thumb);
      }
      const [row] = await db
        .insert(feedback)
        .values({
          id,
          category: parsed.data.category,
          note: parsed.data.note,
          context: parsed.data.context,
          image,
          thumb,
          width: shot?.width ?? null,
          height: shot?.height ?? null,
        })
        .returning();
      return reply.code(201).send(feedbackView(row!));
    } catch (err) {
      await Promise.all([image, thumb].filter((f) => f).map((f) => rm(join(root, f!), { force: true })));
      throw err;
    }
  });

  app.get("/api/feedback", { schema: { querystring: FeedbackQuerySchema } }, (req) => listFeedback(db, req.query));

  app.get("/api/feedback/:id", { schema: { params: IdParams } }, (req) => getFeedback(db, req.params.id));

  app.get(
    "/api/feedback/:id/image",
    { schema: { params: IdParams, querystring: z.object({ size: z.enum(["full", "thumb"]).default("full") }) } },
    async (req, reply) => {
      const file = await feedbackFile(db, req.params.id, req.query.size);
      if (!file) throw new NotFoundError("That feedback has no image");
      return reply
        .header("content-type", req.query.size === "full" ? "image/png" : "image/webp")
        .header("cache-control", "private, max-age=31536000, immutable")
        .send(createReadStream(join(root, file)));
    },
  );

  app.patch("/api/feedback/:id", { schema: { params: IdParams, body: FeedbackPatchSchema } }, (req) =>
    patchFeedback(db, req.params.id, req.body),
  );

  app.delete("/api/feedback/:id", { schema: { params: IdParams } }, async (req, reply) => {
    const [row] = await db.delete(feedback).where(eq(feedback.id, req.params.id)).returning();
    if (!row) throw new NotFoundError("No such feedback");
    await Promise.all([row.image, row.thumb].filter((f) => f).map((f) => rm(join(root, f!), { force: true })));
    return reply.code(204).send();
  });
};
