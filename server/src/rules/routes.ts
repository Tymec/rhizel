import { TargetsPutSchema } from "@rhizel/shared";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { listTargets, putTargets } from "./targets.js";

const IdParams = z.object({ id: z.uuid() });

/** Targets (M5a design §1). */
export const rulesRoutes: FastifyPluginAsyncZod = async (app) => {
  const { db } = app;
  app.get("/api/systems/:id/targets", { schema: { params: IdParams } }, async (req) => listTargets(db, req.params.id));
  app.put("/api/systems/:id/targets", { schema: { params: IdParams, body: TargetsPutSchema } }, async (req) => {
    await db.transaction((tx) => putTargets(tx, req.params.id, req.body));
    return listTargets(db, req.params.id);
  });
};
