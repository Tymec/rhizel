import { KeyCreateSchema } from "@rhizel/shared";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { createKey, listKeys, revokeKey } from "./service.js";

const IdParams = z.object({ id: z.uuid() });

/** Settings › Assistants. Session only: a key can never make or revoke keys. */
export const keyRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get("/api/keys", async () => listKeys(app.db));
  app.post("/api/keys", { schema: { body: KeyCreateSchema } }, async (req, reply) =>
    reply.code(201).send(await app.db.transaction((tx) => createKey(tx, req.body))),
  );
  app.post("/api/keys/:id/revoke", { schema: { params: IdParams } }, async (req) =>
    app.db.transaction((tx) => revokeKey(tx, req.params.id)),
  );
};
