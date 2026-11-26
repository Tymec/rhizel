import { todayIn, WishGotSchema, WishInputSchema, WishPatchSchema, WishQuerySchema } from "@rhizel/shared";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { timezoneFor } from "../settings/service.js";
import { createWish, deleteWish, getWish, gotWish, listWishes, patchWish, putBack } from "./service.js";

const IdParams = z.object({ id: z.uuid() });

export const wishRoutes: FastifyPluginAsyncZod = async (app) => {
  const { db } = app;
  const today = async () => todayIn(await timezoneFor(db, app.config));

  app.get("/api/wishes", { schema: { querystring: WishQuerySchema } }, async (req) =>
    listWishes(db, { include_got: req.query.include_got === "true" }, await today()),
  );
  app.get("/api/wishes/:id", { schema: { params: IdParams } }, async (req) =>
    getWish(db, req.params.id, await today()),
  );
  app.post("/api/wishes", { schema: { body: WishInputSchema } }, async (req, reply) =>
    reply.code(201).send(await createWish(db, req.body, await today())),
  );
  app.patch("/api/wishes/:id", { schema: { params: IdParams, body: WishPatchSchema } }, async (req) =>
    patchWish(db, req.params.id, req.body, await today()),
  );
  app.delete("/api/wishes/:id", { schema: { params: IdParams } }, async (req) => deleteWish(db, req.params.id));
  app.post("/api/wishes/:id/got", { schema: { params: IdParams, body: WishGotSchema } }, async (req) =>
    gotWish(db, req.params.id, req.body, await today()),
  );
  app.post("/api/wishes/:id/back", { schema: { params: IdParams } }, async (req) =>
    putBack(db, req.params.id, await today()),
  );
};
