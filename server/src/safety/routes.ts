import {
  NodeIdSchema,
  RecordSafetyTestSchema,
  SafetyAckRequestSchema,
  SafetyMaintenanceRequestSchema,
  SafetySilenceRequestSchema,
  SafetyTestListQuerySchema,
  SafetyTestModeRequestSchema,
} from "@rhizel/shared";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { clockNow } from "../clock.js";
import { requireRuntime } from "../nodes/service.js";
import {
  getSafetyOverview,
  listSafetyTests,
  recordSafetyTest,
  sendMaintenance,
  sendSafetyAck,
  sendSafetySilence,
  sendTestMode,
} from "./service.js";

const Params = z.object({ id: NodeIdSchema });

/** Safety overview, monthly probe tests, and RPC commands (M5c §3.3). */
export const safetyRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get("/api/safety", () => getSafetyOverview(app.db, app.config, clockNow()));

  app.get("/api/safety/tests", { schema: { querystring: SafetyTestListQuerySchema } }, (req) =>
    listSafetyTests(app.db, req.query),
  );

  app.post("/api/safety/tests", { schema: { body: RecordSafetyTestSchema } }, async (req, reply) => {
    const row = await recordSafetyTest(app.db, app.config, app.bus, req.body, clockNow());
    void app.lights.syncNode(app.db, app.config, app.nodes, req.body.node_id).catch(() => {});
    return reply.code(201).send(row);
  });

  app.post(
    "/api/safety/nodes/:id/ack",
    { schema: { params: Params, body: SafetyAckRequestSchema.optional() } },
    async (req) => {
      const rt = requireRuntime(app.nodes);
      return sendSafetyAck(app.db, rt, req.params.id, req.body ?? { scope: "latch" });
    },
  );

  app.post(
    "/api/safety/nodes/:id/silence",
    { schema: { params: Params, body: SafetySilenceRequestSchema.optional() } },
    async (req) => {
      const rt = requireRuntime(app.nodes);
      return sendSafetySilence(app.db, rt, req.params.id, req.body ?? { minutes: 15 });
    },
  );

  app.post(
    "/api/safety/nodes/:id/maintenance",
    { schema: { params: Params, body: SafetyMaintenanceRequestSchema } },
    async (req) => {
      const rt = requireRuntime(app.nodes);
      return sendMaintenance(app.db, rt, req.params.id, req.body);
    },
  );

  app.post(
    "/api/safety/nodes/:id/test-mode",
    { schema: { params: Params, body: SafetyTestModeRequestSchema } },
    async (req) => {
      const rt = requireRuntime(app.nodes);
      return sendTestMode(app.db, rt, req.params.id, req.body);
    },
  );
};
