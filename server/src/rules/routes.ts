import { NodeIdSchema, TargetsPutSchema } from "@rhizel/shared";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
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
