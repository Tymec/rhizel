import { VesselInputSchema, VesselPatchSchema, VesselQuerySchema } from "@hydrocore/shared";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { createVessel, getVesselView, listVessels, patchVessel } from "./vessels.js";

const IdParams = z.object({ id: z.uuid() });

export const propagationRoutes: FastifyPluginAsyncZod = async (app) => {
  const { db } = app;

  app.get("/api/vessels", { schema: { querystring: VesselQuerySchema } }, async (req) => listVessels(db, req.query));
  app.get("/api/vessels/:id", { schema: { params: IdParams } }, async (req) => getVesselView(db, req.params.id));
  app.post("/api/vessels", { schema: { body: VesselInputSchema } }, async (req, reply) => reply.code(201).send(await createVessel(db, req.body)));
  app.patch("/api/vessels/:id", { schema: { params: IdParams, body: VesselPatchSchema } }, async (req) => patchVessel(db, req.params.id, req.body));
};
