import multipart from "@fastify/multipart";
import { PHOTO_LIMITS } from "@rhizel/shared";
import { and, eq, isNull } from "drizzle-orm";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { withActor } from "../activity/context.js";
import { accessKey } from "../db/schema.js";
import { ConflictError, invalid, NotFoundError } from "../errors.js";
import { PHOTO_MESSAGES, processImage } from "../photos/process.js";
import { storePhoto } from "../photos/service.js";
import { removePhotoFiles } from "../photos/store.js";
import { checkOrigin } from "./auth.js";

const TokenParams = z.object({ token: z.string().min(1).max(100) });
const GONE = "That upload link isn't valid any more. Ask the assistant for a new one.";
const ONLY_FILE = "Only the file goes in the upload (the field file); the caption is set in add_photo";

/** The photo's bytes from the form: exactly one file, no other fields. */
async function readFile(req: FastifyRequest): Promise<Buffer> {
  if (!req.isMultipart()) throw invalid("Send the photo as multipart/form-data, in the field file");
  let data: Buffer | null = null;
  try {
    for await (const part of req.parts()) {
      if (part.type !== "file" || part.fieldname !== "file") throw invalid(ONLY_FILE);
      data = await part.toBuffer();
    }
  } catch (err) {
    const code = (err as { code?: string }).code;
    if (code === "FST_REQ_FILE_TOO_LARGE") throw invalid(PHOTO_MESSAGES.tooBig);
    if (code === "FST_FIELDS_LIMIT" || code === "FST_FILES_LIMIT" || code === "FST_PARTS_LIMIT")
      throw invalid(ONLY_FILE);
    throw err;
  }
  if (!data || data.length === 0) throw invalid("Choose a photo");
  return data;
}

/**
 * Where `add_photo`'s curl command sends the file (outside /api/: no session cookie and no key header, the
 * one-time token is the credential). Stored exactly like an upload in the app, as the key's assistant.
 */
export async function photoUploadRoutes(app: FastifyInstance): Promise<void> {
  const { db } = app;
  const root = app.config.photoDir;
  await app.register(multipart, { limits: { fileSize: PHOTO_LIMITS.maxBytes, files: 1, fields: 0 } });

  app.post("/mcp/photos/:token", async (req, reply) => {
    checkOrigin(req, app.config);
    const { token } = TokenParams.parse(req.params);
    const take = app.photoTickets.take(token);
    if (take.state === "gone") throw new NotFoundError(GONE);
    if (take.state === "busy")
      throw new ConflictError("That photo is still uploading. Wait for it, then check its photos.");
    if (take.state === "done") return reply.code(200).send(take.photo);
    const { ticket } = take;
    let stored = false;
    try {
      const img = await processImage(await readFile(req));
      // Checked again right before storing: the key may have been revoked while the file came in. The share lock
      // makes a revoke (which locks the key row for update) wait for this photo, or this photo wait for it.
      const actor = { type: "assistant" as const, id: ticket.keyId, label: ticket.keyName, reason: ticket.reason };
      // The files, if the outer transaction fails after storePhoto wrote them.
      const written: string[] = [];
      const view = await withActor(actor, () =>
        db.transaction(async (tx) => {
          const [key] = await tx
            .select({ id: accessKey.id })
            .from(accessKey)
            .where(and(eq(accessKey.id, ticket.keyId), isNull(accessKey.revokedAt)))
            .for("share");
          if (!key || !app.photoTickets.live(token)) throw new NotFoundError(GONE);
          return storePhoto(
            tx,
            root,
            img,
            {
              owner_type: ticket.owner_type,
              owner_id: ticket.owner_id,
              caption: ticket.caption,
            },
            written,
          );
        }),
      ).catch(async (err) => {
        await removePhotoFiles(root, written);
        throw err;
      });
      stored = true;
      app.photoTickets.finish(token, view);
      return reply.code(201).send(view);
    } finally {
      if (!stored) app.photoTickets.giveBack(token);
    }
  });
}
