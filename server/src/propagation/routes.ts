import {
  BatchCountSchema,
  GraduateSchema,
  SeedBatchInputSchema,
  SeedBatchPatchSchema,
  SeedBatchQuerySchema,
  VesselInputSchema,
  VesselPatchSchema,
  VesselQuerySchema,
} from "@hydrocore/shared";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { scopeTimeline } from "../care/timeline.js";
import { todayFor } from "../settings/service.js";
import { addCount, createBatch, getBatchView, graduate, listBatches, setBatchStatus } from "./batches.js";
import { createVessel, getVesselView, listVessels, patchVessel } from "./vessels.js";

const IdParams = z.object({ id: z.uuid() });

export const propagationRoutes: FastifyPluginAsyncZod = async (app) => {
  const { db } = app;
  const ctx = async () => ({ today: await todayFor(db, app.config) });

  app.get("/api/vessels", { schema: { querystring: VesselQuerySchema } }, async (req) => listVessels(db, req.query));
  app.get("/api/vessels/:id/timeline", { schema: { params: IdParams } }, async (req) =>
    scopeTimeline(db, "vessel", req.params.id),
  );
  app.get("/api/vessels/:id", { schema: { params: IdParams } }, async (req) => getVesselView(db, req.params.id));
  app.post("/api/vessels", { schema: { body: VesselInputSchema } }, async (req, reply) =>
    reply.code(201).send(await createVessel(db, req.body)),
  );
  app.patch("/api/vessels/:id", { schema: { params: IdParams, body: VesselPatchSchema } }, async (req) =>
    patchVessel(db, req.params.id, req.body),
  );

  app.get("/api/seed-batches", { schema: { querystring: SeedBatchQuerySchema } }, async (req) =>
    listBatches(db, req.query),
  );
  app.get("/api/seed-batches/:id", { schema: { params: IdParams } }, async (req) => getBatchView(db, req.params.id));
  app.post("/api/seed-batches", { schema: { body: SeedBatchInputSchema } }, async (req, reply) =>
    reply.code(201).send(await createBatch(db, req.body, await ctx())),
  );
  app.patch("/api/seed-batches/:id", { schema: { params: IdParams, body: SeedBatchPatchSchema } }, async (req) =>
    setBatchStatus(db, req.params.id, req.body.status),
  );
  app.post("/api/seed-batches/:id/counts", { schema: { params: IdParams, body: BatchCountSchema } }, async (req) =>
    addCount(db, req.params.id, req.body),
  );
  app.post("/api/seed-batches/:id/graduate", { schema: { params: IdParams, body: GraduateSchema } }, async (req) =>
    graduate(db, req.params.id, req.body, await ctx()),
  );
};
