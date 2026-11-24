import { ActivityQuerySchema } from "@hydrocore/shared";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { listActivity } from "./query.js";

export const activityRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get("/api/activity", { schema: { querystring: ActivityQuerySchema } }, async (req) =>
    listActivity(app.db, app.config, req.query),
  );
};
