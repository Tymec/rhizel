import { CARE_KINDS, CARE_SCOPES, MaintenanceInputSchema, ReadingInputSchema, RuleInputSchema, RulePatchSchema } from "@hydrocore/shared";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { careStatus, createRule, deleteRule, listRules, patchRule } from "./rules.js";
import { addMaintenance, addReading, deleteMaintenance, deleteReading, latestReadings, listMaintenance } from "./logs.js";

const IdParams = z.object({ id: z.uuid() });
const ScopeQuery = z.object({ scope_type: z.enum(CARE_SCOPES), scope_id: z.uuid() });

export const careRoutes: FastifyPluginAsyncZod = async (app) => {
  const { db } = app;

  app.post("/api/maintenance", { schema: { body: MaintenanceInputSchema } }, async (req, reply) =>
    reply.code(201).send(await db.transaction((tx) => addMaintenance(tx, req.body))),
  );
  app.get("/api/maintenance", { schema: { querystring: ScopeQuery.extend({ kind: z.enum(CARE_KINDS).optional() }) } }, async (req) => listMaintenance(db, req.query));
  app.delete("/api/maintenance/:id", { schema: { params: IdParams } }, async (req, reply) => {
    await deleteMaintenance(db, req.params.id);
    return reply.code(204).send();
  });

  app.post("/api/readings", { schema: { body: ReadingInputSchema } }, async (req, reply) => reply.code(201).send(await db.transaction((tx) => addReading(tx, req.body))));
  app.get("/api/readings/latest", { schema: { querystring: ScopeQuery } }, async (req) => latestReadings(db, req.query.scope_type, req.query.scope_id));
  app.delete("/api/readings/:id", { schema: { params: IdParams } }, async (req, reply) => {
    await deleteReading(db, req.params.id);
    return reply.code(204).send();
  });

  app.get("/api/care/status", { schema: { querystring: ScopeQuery } }, async (req) => careStatus(db, app.config, req.query.scope_type, req.query.scope_id));
  app.get("/api/care/rules", { schema: { querystring: ScopeQuery } }, async (req) => listRules(db, req.query.scope_type, req.query.scope_id));
  app.post("/api/care/rules", { schema: { body: RuleInputSchema } }, async (req, reply) => reply.code(201).send(await createRule(db, req.body)));
  app.patch("/api/care/rules/:id", { schema: { params: IdParams, body: RulePatchSchema } }, async (req) => patchRule(db, req.params.id, req.body));
  app.delete("/api/care/rules/:id", { schema: { params: IdParams } }, async (req, reply) => {
    await deleteRule(db, req.params.id);
    return reply.code(204).send();
  });
};
