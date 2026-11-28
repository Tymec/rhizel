import { NodeIdSchema, SERIES_RANGES, TARGET_METRICS, TargetsPutSchema } from "@rhizel/shared";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { assertScope } from "../care/logs.js";
import { entitySeries, systemSeries } from "../nodes/series.js";
import { ackAlert, listAlerts } from "./alerts.js";
import { listTargets, putTargets } from "./targets.js";

const IdParams = z.object({ id: z.uuid() });
const AlertQuery = z.object({
  system_id: z.uuid().optional(),
  node_id: NodeIdSchema.optional(),
  open: z.enum(["true", "false"]).optional(),
  days: z.coerce.number().int().min(1).max(365).optional(),
});

/** Targets and alerts (M5a design §1, §6). */
export const rulesRoutes: FastifyPluginAsyncZod = async (app) => {
  const { db } = app;
  app.get(
    "/api/systems/:id/series",
    {
      schema: {
        params: IdParams,
        querystring: z.object({ metric: z.enum(TARGET_METRICS), range: z.enum(SERIES_RANGES) }),
      },
    },
    async (req) => {
      await assertScope(db, "system", req.params.id);
      return systemSeries(db, req.params.id, req.query.metric, req.query.range);
    },
  );
  app.get(
    "/api/nodes/:id/entities/:entity/series",
    {
      schema: {
        params: z.object({ id: NodeIdSchema, entity: z.string().min(1).max(64) }),
        querystring: z.object({ range: z.enum(SERIES_RANGES) }),
      },
    },
    async (req) => entitySeries(db, req.params.id, req.params.entity, req.query.range),
  );
  app.get("/api/alerts", { schema: { querystring: AlertQuery } }, async (req) =>
    listAlerts(db, { ...req.query, open: req.query.open === "true" }),
  );
  app.post("/api/alerts/:id/ack", { schema: { params: IdParams } }, async (req) => {
    const view = await db.transaction((tx) => ackAlert(tx, req.params.id));
    app.bus.emit({
      type: "live",
      event: { type: "alert", id: view.id, change: "acked", system_ids: view.scope.system_ids },
    });
    return view;
  });
  app.get("/api/systems/:id/targets", { schema: { params: IdParams } }, async (req) => listTargets(db, req.params.id));
  app.put("/api/systems/:id/targets", { schema: { params: IdParams, body: TargetsPutSchema } }, async (req) => {
    await db.transaction((tx) => putTargets(tx, req.params.id, req.body));
    return listTargets(db, req.params.id);
  });
};
