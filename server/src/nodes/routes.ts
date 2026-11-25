import { type BrokerInfo, NodeAttachSchema, NodeCreateSchema, NodeIdSchema, NodeUpdateSchema } from "@rhizel/shared";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { timezoneFor } from "../settings/service.js";
import { posixTz } from "./posixTz.js";
import {
  addNode,
  attachNode,
  clearBad,
  detachNode,
  newPassword,
  removeNode,
  requireRuntime,
  updateNode,
} from "./service.js";
import { systemNodeCards } from "./values.js";
import { getNode, listNodes } from "./views.js";

const Params = z.object({ id: NodeIdSchema });

/** Settings › Nodes (M2). Reads work without a broker; changes need one. */
export const nodeRoutes: FastifyPluginAsyncZod = async (app) => {
  const missing = () => app.nodes?.missingLogins ?? new Set<string>();
  const view = (id: string) => getNode(app.db, missing(), id, new Date());

  app.get("/api/nodes/broker", async (): Promise<BrokerInfo> => {
    const m = app.config.mqtt;
    const tz = posixTz(await timezoneFor(app.db, app.config));
    return { configured: Boolean(app.nodes), host: m?.nodeHost ?? null, port: m?.nodePort ?? 1883, tz };
  });
  app.get(
    "/api/nodes",
    { schema: { querystring: z.object({ removed: z.enum(["true", "false"]).optional() }) } },
    (req) => listNodes(app.db, missing(), new Date(), { removed: req.query.removed === "true" }),
  );
  app.get("/api/nodes/:id", { schema: { params: Params } }, (req) => view(req.params.id));
  app.get("/api/systems/:id/nodes", { schema: { params: z.object({ id: z.uuid() }) } }, (req) =>
    systemNodeCards(app.db, req.params.id, new Date()),
  );

  app.post("/api/nodes", { schema: { body: NodeCreateSchema } }, async (req, reply) => {
    const rt = requireRuntime(app.nodes);
    const tz = await timezoneFor(app.db, app.config);
    return reply.code(201).send(await app.db.transaction((tx) => addNode(tx, rt, req.body.id, tz)));
  });
  app.post("/api/nodes/:id/password", { schema: { params: Params } }, async (req) => {
    const rt = requireRuntime(app.nodes);
    const tz = await timezoneFor(app.db, app.config);
    return app.db.transaction((tx) => newPassword(tx, rt, req.params.id, tz));
  });
  app.patch("/api/nodes/:id", { schema: { params: Params, body: NodeUpdateSchema } }, async (req) => {
    const rt = requireRuntime(app.nodes);
    const tz = await timezoneFor(app.db, app.config);
    await app.db.transaction((tx) => updateNode(tx, rt, req.params.id, req.body, tz));
    return view(req.params.id);
  });
  app.post("/api/nodes/:id/attach", { schema: { params: Params, body: NodeAttachSchema } }, async (req) => {
    const rt = requireRuntime(app.nodes);
    const tz = await timezoneFor(app.db, app.config);
    await app.db.transaction((tx) => attachNode(tx, rt, req.params.id, req.body, tz));
    return view(req.params.id);
  });
  app.post("/api/nodes/:id/detach", { schema: { params: Params } }, async (req) => {
    requireRuntime(app.nodes);
    await app.db.transaction((tx) => detachNode(tx, req.params.id));
    return view(req.params.id);
  });
  app.post("/api/nodes/:id/bad/clear", { schema: { params: Params } }, async (req) => {
    await app.db.transaction((tx) => clearBad(tx, req.params.id));
    return view(req.params.id);
  });
  app.delete("/api/nodes/:id", { schema: { params: Params } }, async (req, reply) => {
    const rt = requireRuntime(app.nodes);
    await app.db.transaction((tx) => removeNode(tx, rt, req.params.id));
    return reply.code(204).send();
  });
};
