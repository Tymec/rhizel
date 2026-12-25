import { ActivityQuerySchema, UndoQuerySchema, UndoSchema } from "@rhizel/shared";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { announceUndone } from "../guides/service.js";
import { getActivityEntry, listActivity } from "./query.js";
import { previewUndo, undoChange } from "./undo.js";

const IdParams = z.object({ id: z.uuid() });

export const activityRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get("/api/activity", { schema: { querystring: ActivityQuerySchema } }, async (req) =>
    listActivity(app.db, app.config, req.query),
  );

  app.get("/api/activity/:id", { schema: { params: IdParams } }, async (req) =>
    getActivityEntry(app.db, req.params.id),
  );

  // What undoing it would do; changes nothing.
  app.get("/api/activity/:id/undo", { schema: { params: IdParams, querystring: UndoQuerySchema } }, async (req) =>
    previewUndo(app.db, app.config, req.params.id, req.query.all),
  );

  app.post("/api/activity/:id/undo", { schema: { params: IdParams, body: UndoSchema } }, async (req) => {
    const out = await undoChange(app.db, app.config, req.params.id, req.body);
    announceUndone(app.bus, out.parts);
    return out;
  });
};
