import {
  BatchCountSchema,
  GraduateSchema,
  JournalInputSchema,
  JournalPatchSchema,
  PacketInputSchema,
  PacketPatchSchema,
  PacketQuerySchema,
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
import { batchHeat } from "../gear/heatRecord.js";
import { withIdempotency } from "../offline/idempotency.js";
import { addJournal, deleteJournal, listBatchNotes, patchJournal, restoreJournal } from "../plants/logs.js";
import { timezoneFor } from "../settings/service.js";
import { addCount, createBatch, getBatchView, graduate, listBatches, patchBatch, ungraduate } from "./batches.js";
import {
  createPacket,
  deletePacket,
  getPacketView,
  listPackets,
  patchPacket,
  restorePacket,
  useUpPacket,
} from "./packets.js";
import { createVessel, getVesselView, listVessels, patchVessel } from "./vessels.js";

const IdParams = z.object({ id: z.uuid() });
const NoteParams = z.object({ id: z.uuid(), entryId: z.uuid() });

export const propagationRoutes: FastifyPluginAsyncZod = async (app) => {
  const { db } = app;
  const tz = () => timezoneFor(db, app.config);

  app.get("/api/vessels", { schema: { querystring: VesselQuerySchema } }, async (req) => listVessels(db, req.query));
  app.get("/api/vessels/:id/timeline", { schema: { params: IdParams } }, async (req) =>
    scopeTimeline(db, "vessel", req.params.id, await tz()),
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
  // A batch's notes: the same entries as a plant's, owned by the batch.
  app.get("/api/seed-batches/:id/journal", { schema: { params: IdParams } }, async (req) =>
    listBatchNotes(db, req.params.id),
  );
  app.post(
    "/api/seed-batches/:id/journal",
    { schema: { params: IdParams, body: JournalInputSchema } },
    async (req, reply) =>
      withIdempotency(db, req, reply, 201, (ex) => addJournal(ex, { batchId: req.params.id }, req.body)),
  );
  app.patch(
    "/api/seed-batches/:id/journal/:entryId",
    { schema: { params: NoteParams, body: JournalPatchSchema } },
    async (req) => patchJournal(db, { batchId: req.params.id }, req.params.entryId, req.body),
  );
  app.delete("/api/seed-batches/:id/journal/:entryId", { schema: { params: NoteParams } }, async (req, reply) => {
    await deleteJournal(db, app.config.photoDir, { batchId: req.params.id }, req.params.entryId);
    return reply.code(204).send();
  });
  app.post("/api/seed-batches/:id/journal/:entryId/restore", { schema: { params: NoteParams } }, async (req, reply) => {
    await restoreJournal(db, { batchId: req.params.id }, req.params.entryId);
    return reply.code(204).send();
  });
  app.get("/api/seed-batches/:id/heat", { schema: { params: IdParams } }, async (req) =>
    batchHeat(db, req.params.id, await tz()),
  );
  app.post("/api/seed-batches", { schema: { body: SeedBatchInputSchema } }, async (req, reply) => {
    const zone = await tz();
    return reply.code(201).send(await createBatch(db, req.body, { today: todayIn(zone) }, zone));
  });
  app.patch("/api/seed-batches/:id", { schema: { params: IdParams, body: SeedBatchPatchSchema } }, async (req) =>
    patchBatch(db, req.params.id, req.body, await tz()),
  );
  app.post("/api/seed-batches/:id/counts", { schema: { params: IdParams, body: BatchCountSchema } }, async (req) =>
    addCount(db, req.params.id, req.body, await tz()),
  );
  const today = async () => todayIn(await tz());
  app.get("/api/packets", { schema: { querystring: PacketQuerySchema } }, async (req) =>
    listPackets(db, { include_used_up: req.query.include_used_up === "true" }, await today()),
  );
  app.get("/api/packets/:id", { schema: { params: IdParams } }, async (req) => {
    const zone = await tz();
    return getPacketView(db, req.params.id, todayIn(zone), zone);
  });
  app.post("/api/packets", { schema: { body: PacketInputSchema } }, async (req, reply) =>
    reply.code(201).send(await createPacket(db, req.body, await today())),
  );
  app.patch("/api/packets/:id", { schema: { params: IdParams, body: PacketPatchSchema } }, async (req) =>
    patchPacket(db, req.params.id, req.body, await today()),
  );
  app.post("/api/packets/:id/use-up", { schema: { params: IdParams } }, async (req) =>
    useUpPacket(db, req.params.id, await today()),
  );
  app.post("/api/packets/:id/restore", { schema: { params: IdParams } }, async (req) =>
    restorePacket(db, req.params.id, await today()),
  );
  app.delete("/api/packets/:id", { schema: { params: IdParams } }, async (req) =>
    deletePacket(db, app.config.photoDir, req.params.id),
  );

  app.post("/api/seed-batches/:id/graduate", { schema: { params: IdParams, body: GraduateSchema } }, async (req) => {
    const zone = await tz();
    return graduate(db, req.params.id, req.body, { today: todayIn(zone) }, zone);
  });
  // Undo a graduation: the plant goes back into its origin batch as a seedling.
  app.post("/api/plants/:id/ungraduate", { schema: { params: IdParams } }, async (req) =>
    ungraduate(db, app.config.photoDir, req.params.id, await tz()),
  );
};
