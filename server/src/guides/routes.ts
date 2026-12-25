import { GuideInputSchema, GuidePatchSchema, GuideQuerySchema } from "@rhizel/shared";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { createGuide, deleteGuide, getGuide, listGuides, patchGuide } from "./service.js";

const IdParams = z.object({ id: z.uuid() });

export const guideRoutes: FastifyPluginAsyncZod = async (app) => {
  const { db } = app;

  app.get("/api/guides", { schema: { querystring: GuideQuerySchema } }, async (req) => listGuides(db, req.query));
  app.get("/api/guides/:id", { schema: { params: IdParams } }, async (req) => getGuide(db, req.params.id));
  app.post("/api/guides", { schema: { body: GuideInputSchema } }, async (req, reply) =>
    reply.code(201).send(await createGuide(db, app.bus, req.body)),
  );
  app.patch("/api/guides/:id", { schema: { params: IdParams, body: GuidePatchSchema } }, async (req) =>
    patchGuide(db, app.bus, req.params.id, req.body),
  );
  app.delete("/api/guides/:id", { schema: { params: IdParams } }, async (req) =>
    deleteGuide(db, app.bus, app.config.photoDir, req.params.id),
  );
};
