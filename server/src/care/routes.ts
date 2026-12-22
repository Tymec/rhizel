import { randomUUID } from "node:crypto";
import {
  CARE_KINDS,
  CARE_SCOPES,
  CatchUpSchema,
  DoneSchema,
  MaintenanceInputSchema,
  ReadingInputSchema,
  RuleInputSchema,
  RulePatchSchema,
  SkipSchema,
  SnoozeSchema,
  UPKEEP_SCOPES,
} from "@rhizel/shared";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { inGroup } from "../activity/context.js";
import { clockNow } from "../clock.js";
import { systemReadings } from "../nodes/values.js";
import { notWatched } from "../nodes/watch.js";
import { withIdempotency } from "../offline/idempotency.js";
import { catchUp, undoCatchUp } from "./catchUp.js";
import { addMaintenance, deleteMaintenance, deleteReading, latestReadings, listMaintenance } from "./logs.js";
import { careStatus, createRule, deleteRule, listRules, patchRule } from "./rules.js";
import {
  careSummary,
  completeTask,
  listTasks,
  logReadingWithChecks,
  recheckReadings,
  reopenTaskFor,
  skipTask,
  snoozeTask,
} from "./tasks.js";

const IdParams = z.object({ id: z.uuid() });
const TaskParams = z.object({ id: z.string().max(60) });
/** Readings stay on the care scopes; equipment has no pH or EC. */
const ScopeQuery = z.object({ scope_type: z.enum(CARE_SCOPES), scope_id: z.uuid() });
/** Rules, status and maintenance also take equipment. */
const UpkeepScopeQuery = z.object({ scope_type: z.enum(UPKEEP_SCOPES), scope_id: z.uuid() });

export const careRoutes: FastifyPluginAsyncZod = async (app) => {
  const { db } = app;

  app.post("/api/maintenance", { schema: { body: MaintenanceInputSchema } }, async (req, reply) =>
    withIdempotency(db, req, reply, 201, (ex) => ex.transaction((tx) => addMaintenance(tx, req.body))),
  );
  app.get(
    "/api/maintenance",
    { schema: { querystring: UpkeepScopeQuery.extend({ kind: z.enum(CARE_KINDS).optional() }) } },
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
    const res = await withIdempotency(db, req, reply, 201, (ex) => logReadingWithChecks(ex, app.config, req.body));
    if (req.body.scope_type === "system") {
      void app.lights.syncSystems(app.db, app.config, app.nodes, [req.body.scope_id]).catch(() => {});
    }
    return res;
  });
  app.get("/api/readings/latest", { schema: { querystring: ScopeQuery } }, async (req) => {
    const manual = await latestReadings(db, req.query.scope_type, req.query.scope_id);
    // A system shows its nodes' values too (M2, display only).
    return req.query.scope_type === "system" ? systemReadings(db, req.query.scope_id, manual, clockNow()) : manual;
  });
  app.delete("/api/readings/:id", { schema: { params: IdParams } }, async (req, reply) => {
    await inGroup(randomUUID(), () =>
      db.transaction(async (tx) => {
        const scope = await deleteReading(tx, req.params.id);
        await recheckReadings(tx, app.config, scope);
      }),
    );
    return reply.code(204).send();
  });

  app.get("/api/care/status", { schema: { querystring: UpkeepScopeQuery } }, async (req) =>
    careStatus(db, app.config, req.query.scope_type, req.query.scope_id),
  );
  app.get("/api/care/rules", { schema: { querystring: UpkeepScopeQuery } }, async (req) =>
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
  app.post("/api/tasks/:id/done", { schema: { params: TaskParams, body: DoneSchema } }, async (req, reply) => {
    let completedSystemId: string | null = null;
    const res = await withIdempotency(db, req, reply, 201, (ex) =>
      inGroup(randomUUID(), () =>
        completeTask(ex, app.config, req.params.id, req.body, (scope) => {
          if (scope.type === "system") completedSystemId = scope.id;
        }),
      ),
    );
    if (completedSystemId) {
      void app.lights.syncSystems(app.db, app.config, app.nodes, [completedSystemId]).catch(() => {});
      void app.lights.ackBatteryForSystem(app.db, app.config, app.nodes, completedSystemId).catch(() => {});
    }
    return res;
  });
  app.post("/api/tasks/:id/snooze", { schema: { params: TaskParams, body: SnoozeSchema } }, async (req, reply) =>
    withIdempotency(db, req, reply, 204, async (ex) => {
      await ex.transaction((tx) =>
        snoozeTask(tx, app.config, req.params.id, req.body.days, req.body.at, req.body.seen_at),
      );
    }),
  );
  app.post("/api/tasks/:id/skip", { schema: { params: TaskParams, body: SkipSchema.nullish() } }, async (req, reply) =>
    withIdempotency(db, req, reply, 204, async (ex) => {
      await ex.transaction((tx) =>
        skipTask(tx, req.params.id, req.body?.at, { config: app.config, seenAt: req.body?.seen_at }),
      );
    }),
  );
  app.post("/api/tasks/catch-up", { schema: { body: CatchUpSchema } }, async (req, reply) =>
    withIdempotency(db, req, reply, 200, (ex) => ex.transaction((tx) => catchUp(tx, app.config, req.body))),
  );
  app.post("/api/tasks/catch-up/:id/undo", { schema: { params: IdParams } }, async (req, reply) =>
    withIdempotency(db, req, reply, 200, (ex) => ex.transaction((tx) => undoCatchUp(tx, req.params.id))),
  );
  app.get("/api/care/summary", async () => careSummary(db, app.config));
  app.get("/api/care/not-watched", async () => notWatched(db, clockNow()));
};
