import { randomUUID } from "node:crypto";
import {
  CARE_KINDS,
  CARE_SCOPES,
  DoneSchema,
  MaintenanceInputSchema,
  ReadingInputSchema,
  RuleInputSchema,
  RulePatchSchema,
  SnoozeSchema,
} from "@hydrocore/shared";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { inGroup } from "../activity/context.js";
import {
  addMaintenance,
  addReading,
  assertScope,
  deleteMaintenance,
  deleteReading,
  latestReadings,
  listMaintenance,
} from "./logs.js";
import { careStatus, createRule, deleteRule, listRules, patchRule } from "./rules.js";
import {
  careSummary,
  checkReadingTargets,
  completeTask,
  listTasks,
  recheckReadings,
  reopenTaskFor,
  skipTask,
  snoozeTask,
  systemTargets,
} from "./tasks.js";

const IdParams = z.object({ id: z.uuid() });
const TaskParams = z.object({ id: z.string().max(60) });
const ScopeQuery = z.object({ scope_type: z.enum(CARE_SCOPES), scope_id: z.uuid() });

export const careRoutes: FastifyPluginAsyncZod = async (app) => {
  const { db } = app;

  app.post("/api/maintenance", { schema: { body: MaintenanceInputSchema } }, async (req, reply) =>
    reply.code(201).send(await db.transaction((tx) => addMaintenance(tx, req.body))),
  );
  app.get(
    "/api/maintenance",
    { schema: { querystring: ScopeQuery.extend({ kind: z.enum(CARE_KINDS).optional() }) } },
    async (req) => listMaintenance(db, req.query),
  );
  app.delete("/api/maintenance/:id", { schema: { params: IdParams } }, async (req, reply) => {
    await inGroup(randomUUID(), () =>
      db.transaction(async (tx) => {
        await deleteMaintenance(tx, req.params.id);
        await reopenTaskFor(tx, req.params.id);
      }),
    );
    return reply.code(204).send();
  });

  app.post("/api/readings", { schema: { body: ReadingInputSchema } }, async (req, reply) => {
    // The reading and any task the reading check opens share one activity group.
    const result = await inGroup(randomUUID(), () =>
      db.transaction(async (tx) => {
        const r = await addReading(tx, req.body);
        await checkReadingTargets(tx, app.config, r.scope, req.body);
        return r;
      }),
    );
    return reply.code(201).send(result);
  });
  app.get("/api/readings/latest", { schema: { querystring: ScopeQuery } }, async (req) =>
    latestReadings(db, req.query.scope_type, req.query.scope_id),
  );
  app.delete("/api/readings/:id", { schema: { params: IdParams } }, async (req, reply) => {
    await inGroup(randomUUID(), () =>
      db.transaction(async (tx) => {
        const scope = await deleteReading(tx, req.params.id);
        await recheckReadings(tx, app.config, scope);
      }),
    );
    return reply.code(204).send();
  });

  app.get("/api/care/status", { schema: { querystring: ScopeQuery } }, async (req) =>
    careStatus(db, app.config, req.query.scope_type, req.query.scope_id),
  );
  app.get("/api/care/rules", { schema: { querystring: ScopeQuery } }, async (req) =>
    listRules(db, req.query.scope_type, req.query.scope_id),
  );
  app.post("/api/care/rules", { schema: { body: RuleInputSchema } }, async (req, reply) =>
    reply.code(201).send(await db.transaction((tx) => createRule(tx, req.body))),
  );
  app.patch("/api/care/rules/:id", { schema: { params: IdParams, body: RulePatchSchema } }, async (req) =>
    db.transaction((tx) => patchRule(tx, req.params.id, req.body)),
  );
  app.delete("/api/care/rules/:id", { schema: { params: IdParams } }, async (req, reply) => {
    await db.transaction((tx) => deleteRule(tx, req.params.id));
    return reply.code(204).send();
  });

  app.get(
    "/api/tasks",
    { schema: { querystring: z.object({ days: z.coerce.number().int().min(0).max(365).default(2) }) } },
    async (req) => listTasks(db, app.config, { days: req.query.days }),
  );
  app.post("/api/tasks/:id/done", { schema: { params: TaskParams, body: DoneSchema } }, async (req, reply) =>
    reply.code(201).send(await inGroup(randomUUID(), () => completeTask(db, app.config, req.params.id, req.body))),
  );
  app.post("/api/tasks/:id/snooze", { schema: { params: TaskParams, body: SnoozeSchema } }, async (req, reply) => {
    await db.transaction((tx) => snoozeTask(tx, app.config, req.params.id, req.body.days));
    return reply.code(204).send();
  });
  app.post("/api/tasks/:id/skip", { schema: { params: TaskParams } }, async (req, reply) => {
    await db.transaction((tx) => skipTask(tx, req.params.id));
    return reply.code(204).send();
  });
  app.get("/api/care/summary", async () => careSummary(db, app.config));
  app.get("/api/systems/:id/targets", { schema: { params: IdParams } }, async (req) => {
    await assertScope(db, "system", req.params.id);
    return systemTargets(db, req.params.id);
  });
};
