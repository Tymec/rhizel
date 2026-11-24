import {
  BatchCountSchema,
  GraduateSchema,
  SeedBatchInputSchema,
  SeedBatchPatchSchema,
  SeedBatchQuerySchema,
  todayIn,
  VesselInputSchema,
  VesselPatchSchema,
  VesselQuerySchema,
} from "@rhizel/shared";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { scopeTimeline } from "../care/timeline.js";
import { timezoneFor } from "../settings/service.js";
import { addCount, createBatch, getBatchView, graduate, listBatches, setBatchStatus } from "./batches.js";
import { createVessel, getVesselView, listVessels, patchVessel } from "./vessels.js";

const IdParams = z.object({ id: z.uuid() });

export const propagationRoutes: FastifyPluginAsyncZod = async (app) => {
  const { db } = app;
  const tz = () => timezoneFor(db, app.config);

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
    listBatches(db, req.query, await tz()),
  );
  app.get("/api/seed-batches/:id", { schema: { params: IdParams } }, async (req) =>
    getBatchView(db, req.params.id, await tz()),
  );
  app.post("/api/seed-batches", { schema: { body: SeedBatchInputSchema } }, async (req, reply) => {
    const zone = await tz();
    return reply.code(201).send(await createBatch(db, req.body, { today: todayIn(zone) }, zone));
  });
  app.patch("/api/seed-batches/:id", { schema: { params: IdParams, body: SeedBatchPatchSchema } }, async (req) =>
    setBatchStatus(db, req.params.id, req.body.status, await tz()),
  );
  app.post("/api/seed-batches/:id/counts", { schema: { params: IdParams, body: BatchCountSchema } }, async (req) =>
    addCount(db, req.params.id, req.body, await tz()),
  );
  app.post("/api/seed-batches/:id/graduate", { schema: { params: IdParams, body: GraduateSchema } }, async (req) => {
    const zone = await tz();
    return graduate(db, req.params.id, req.body, { today: todayIn(zone) }, zone);
  });
};
