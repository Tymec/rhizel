import {
  type BrokerInfo,
  CalibrateRequestSchema,
  IdentifyNodeSchema,
  NodeAdoptSchema,
  NodeAttachSchema,
  NodeBindingsSchema,
  NodeCreateSchema,
  NodeIdSchema,
  NodePotPatchSchema,
  NodeUpdateSchema,
  TestLightNodeSchema,
  VerifyBindingsSchema,
} from "@rhizel/shared";
import { eq } from "drizzle-orm";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { clockNow } from "../clock.js";
import { node } from "../db/schema.js";
import { ConflictError, NotFoundError } from "../errors.js";
import { notifyAlert } from "../notify/alerts.js";
import { removePhotoFiles } from "../photos/store.js";
import { scopeInfo } from "../rules/alerts.js";
import { timezoneFor } from "../settings/service.js";
import { adoptNode, updateNodeBindings, verifyBindings } from "./adopt.js";
import { listCalibrations, runCalibrationStep } from "./calibration.js";
import { identifyNode, testNodeLight } from "./light.js";
import { posixTz } from "./posixTz.js";
import { withHeldPublishes } from "./runtime.js";
import {
  addNode,
  attachNode,
  clearBad,
  detachNode,
  newPassword,
  removeNode,
  requireRuntime,
  updateNode,
  updateNodePot,
} from "./service.js";
import { systemNodeCards } from "./values.js";
import { getNode, listNodes } from "./views.js";

const Params = z.object({ id: NodeIdSchema });

/** Settings › Nodes (M2). Reads work without a broker; changes need one. */
export const nodeRoutes: FastifyPluginAsyncZod = async (app) => {
  const missing = () => app.nodes?.missingLogins ?? new Set<string>();
  const view = (id: string) => getNode(app.db, app.config, missing(), id, clockNow());

  app.get("/api/nodes/broker", async (): Promise<BrokerInfo> => {
    const m = app.config.mqtt;
    const tz = posixTz(await timezoneFor(app.db, app.config));
    return { configured: Boolean(app.nodes), host: m?.nodeHost ?? null, port: m?.nodePort ?? 1883, tz };
  });
  app.get(
    "/api/nodes",
    { schema: { querystring: z.object({ removed: z.enum(["true", "false"]).optional() }) } },
    (req) => listNodes(app.db, missing(), clockNow(), { removed: req.query.removed === "true" }),
  );
  app.get("/api/nodes/:id", { schema: { params: Params } }, (req) => view(req.params.id));
  app.get("/api/systems/:id/nodes", { schema: { params: z.object({ id: z.uuid() }) } }, (req) =>
    systemNodeCards(app.db, req.params.id, clockNow()),
  );

  app.post("/api/nodes", { schema: { body: NodeCreateSchema } }, async (req, reply) => {
    const rt = requireRuntime(app.nodes);
    const tz = await timezoneFor(app.db, app.config);
    // The new password must reach the grower: a publish failing after the commit doesn't hide it.
    const created = await withHeldPublishes(app.db, rt, (tx, held) => addNode(tx, held, req.body.id, tz), {
      afterCommit: "ignore",
    });
    return reply.code(201).send(created);
  });
  app.post("/api/nodes/:id/password", { schema: { params: Params } }, async (req) => {
    const rt = requireRuntime(app.nodes);
    const tz = await timezoneFor(app.db, app.config);
    return withHeldPublishes(app.db, rt, (tx, held) => newPassword(tx, held, req.params.id, tz), {
      afterCommit: "ignore",
    });
  });
  app.patch("/api/nodes/:id", { schema: { params: Params, body: NodeUpdateSchema } }, async (req) => {
    const rt = requireRuntime(app.nodes);
    const tz = await timezoneFor(app.db, app.config);
    await withHeldPublishes(app.db, rt, (tx, held) => updateNode(tx, held, req.params.id, req.body, tz));
    return view(req.params.id);
  });
  app.patch("/api/nodes/:id/pot", { schema: { params: Params, body: NodePotPatchSchema } }, async (req) => {
    await app.db.transaction((tx) => updateNodePot(tx, req.params.id, req.body));
    return view(req.params.id);
  });
  app.post("/api/nodes/:id/attach", { schema: { params: Params, body: NodeAttachSchema } }, async (req) => {
    const rt = requireRuntime(app.nodes);
    const tz = await timezoneFor(app.db, app.config);
    await withHeldPublishes(app.db, rt, (tx, held) =>
      attachNode(tx, held, req.params.id, req.body, tz, { simOnAnySystem: app.config.devSimNodes }),
    );
    return view(req.params.id);
  });
  app.post("/api/nodes/:id/adopt", { schema: { params: Params, body: NodeAdoptSchema } }, async (req) => {
    const rt = requireRuntime(app.nodes);
    const tz = await timezoneFor(app.db, app.config);
    await withHeldPublishes(app.db, rt, (tx, held) => adoptNode(tx, held, app.config, req.params.id, req.body, tz));
    void app.lights.syncNode(app.db, app.config, rt, req.params.id, { force: true }).catch(() => {});
    return view(req.params.id);
  });
  app.put("/api/nodes/:id/bindings", { schema: { params: Params, body: NodeBindingsSchema } }, async (req) => {
    const rt = requireRuntime(app.nodes);
    const tz = await timezoneFor(app.db, app.config);
    await withHeldPublishes(app.db, rt, (tx, held) =>
      updateNodeBindings(tx, held, app.config, req.params.id, req.body, tz),
    );
    void app.lights.syncNode(app.db, app.config, rt, req.params.id, { force: true }).catch(() => {});
    return view(req.params.id);
  });
  app.post(
    "/api/nodes/:id/verify-bindings",
    { schema: { params: Params, body: VerifyBindingsSchema } },
    async (req) => {
      const res = await app.db.transaction((tx) => verifyBindings(tx, req.params.id, req.body.entities));
      return { ...res, node: await view(req.params.id) };
    },
  );
  app.post(
    "/api/nodes/:id/identify",
    { schema: { params: Params, body: IdentifyNodeSchema.optional() } },
    async (req) => {
      const rt = requireRuntime(app.nodes);
      return identifyNode(app.db, rt, req.params.id, req.body?.seconds);
    },
  );
  app.post("/api/nodes/:id/test-light", { schema: { params: Params, body: TestLightNodeSchema } }, async (req) => {
    const rt = requireRuntime(app.nodes);
    return testNodeLight(app.db, app.config, rt, req.params.id, req.body.state, req.body.seconds);
  });
  app.post("/api/nodes/:id/calibrate", { schema: { params: Params, body: CalibrateRequestSchema } }, async (req) => {
    const rt = requireRuntime(app.nodes);
    const { alertChanges, ...res } = await runCalibrationStep(app.db, rt, req.params.id, req.body);
    if (alertChanges.length > 0) {
      const now = clockNow();
      for (const { alert: a, change } of alertChanges) {
        void notifyAlert(app.db, app.config, a, change, now).catch(() => {});
        const info = await scopeInfo(app.db, a.scopeType as "node", a.scopeId);
        app.bus.emit({ type: "live", event: { type: "alert", id: a.id, change, system_ids: info.systemIds } });
      }
      void app.lights.syncNode(app.db, app.config, rt, req.params.id).catch(() => {});
    }
    return res;
  });
  app.get("/api/nodes/:id/calibrations", { schema: { params: Params } }, (req) =>
    listCalibrations(app.db, req.params.id),
  );
  app.post(
    "/api/nodes/:id/sim-trigger",
    { schema: { params: Params, body: z.object({ entity_id: z.string().min(1).max(32) }) } },
    async (req) => {
      requireRuntime(app.nodes);
      const [n] = await app.db
        .select({ id: node.id, simulated: node.simulated })
        .from(node)
        .where(eq(node.id, req.params.id));
      if (!n) throw new NotFoundError("No such node");
      if (!n.simulated) throw new ConflictError("Trigger simulation is only available on simulated nodes");
      const value = await app.sims.triggerBinary(req.params.id, req.body.entity_id);
      return { ok: true, entity_id: req.body.entity_id, value };
    },
  );
  app.post("/api/nodes/:id/detach", { schema: { params: Params } }, async (req) => {
    const rt = requireRuntime(app.nodes);
    await app.db.transaction((tx) => detachNode(tx, req.params.id));
    void app.lights.syncNode(app.db, app.config, rt, req.params.id, { force: true }).catch(() => {});
    return view(req.params.id);
  });
  app.post("/api/nodes/:id/bad/clear", { schema: { params: Params } }, async (req) => {
    await app.db.transaction((tx) => clearBad(tx, req.params.id));
    return view(req.params.id);
  });
  app.delete("/api/nodes/:id", { schema: { params: Params } }, async (req, reply) => {
    const rt = requireRuntime(app.nodes);
    const tz = await timezoneFor(app.db, app.config);
    await withHeldPublishes(app.db, rt, (tx, held) => removeNode(tx, held, req.params.id, tz), {
      committed: (files) => removePhotoFiles(app.config.photoDir, files),
    });
    return reply.code(204).send();
  });
};
