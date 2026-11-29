import multipart from "@fastify/multipart";
import { PHOTO_LIMITS } from "@rhizel/shared";
import { and, eq, isNull } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withActor } from "../activity/context.js";
import { accessKey } from "../db/schema.js";
import { invalid, NotFoundError } from "../errors.js";
import { PHOTO_MESSAGES, processImage } from "../photos/process.js";
import { storePhoto } from "../photos/service.js";
import { removePhotoFiles } from "../photos/store.js";
import { checkOrigin } from "./auth.js";

const TokenParams = z.object({ token: z.string().min(1).max(100) });
const GONE = "That upload link isn't valid any more. Ask the assistant for a new one.";

/**
 * Where `add_photo`'s curl command sends the file (outside /api/: no session cookie and no key header, the
 * one-time token is the credential). Stored exactly like an upload in the app, as the key's assistant.
 */
export async function photoUploadRoutes(app: FastifyInstance): Promise<void> {
  const { db } = app;
  const root = app.config.photoDir;
  await app.register(multipart, { limits: { fileSize: PHOTO_LIMITS.maxBytes, files: 1, fields: 2 } });

  app.post("/mcp/photos/:token", async (req, reply) => {
    checkOrigin(req, app.config);
    const { token } = TokenParams.parse(req.params);
    const ticket = app.photoTickets.take(token);
    if (!ticket) throw new NotFoundError(GONE);
    let stored = false;
    try {
      const [key] = await db
        .select({ id: accessKey.id })
        .from(accessKey)
        .where(and(eq(accessKey.id, ticket.keyId), isNull(accessKey.revokedAt)));
      if (!key) {
        app.photoTickets.finish(token);
        throw new NotFoundError(GONE);
      }
      if (!req.isMultipart()) throw invalid("Send the photo as multipart/form-data, in the field file");
      let data: Buffer | null = null;
      try {
        for await (const part of req.parts()) if (part.type === "file") data = await part.toBuffer();
      } catch (err) {
        if ((err as { code?: string }).code === "FST_REQ_FILE_TOO_LARGE") throw invalid(PHOTO_MESSAGES.tooBig);
        throw err;
      }
      if (!data || data.length === 0) throw invalid("Choose a photo");
      const img = await processImage(data);
      const written: string[] = [];
      const actor = { type: "assistant" as const, id: ticket.keyId, label: ticket.keyName };
      try {
        const view = await withActor(actor, () =>
          storePhoto(
            db,
            root,
            img,
            { owner_type: ticket.owner_type, owner_id: ticket.owner_id, caption: ticket.caption },
            written,
          ),
        );
        stored = true;
        app.photoTickets.finish(token);
        return reply.code(201).send(view);
      } catch (err) {
        await removePhotoFiles(root, written);
        throw err;
      }
    } finally {
      if (!stored) app.photoTickets.giveBack(token);
    }
  });
}
