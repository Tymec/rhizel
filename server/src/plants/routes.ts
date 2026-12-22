import {
  BringBackSchema,
  EndSchema,
  HarvestInputSchema,
  HarvestPatchSchema,
  HealthIssueInputSchema,
  HealthIssuePatchSchema,
  HealthScoreInputSchema,
  HealthScorePatchSchema,
  JournalInputSchema,
  JournalPatchSchema,
  MoveSchema,
  PlantInputSchema,
  PlantPatchSchema,
  PlantQuerySchema,
  RecoveryInputSchema,
  ResolveSchema,
  StageSchema,
  TreatmentInputSchema,
} from "@rhizel/shared";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { withIdempotency } from "../offline/idempotency.js";
import { timezoneFor, todayFor } from "../settings/service.js";
import { bringBackOptions, bringBackPlant } from "./bringBack.js";
import { commitImport, previewImport } from "./import.js";
import {
  addHarvest,
  addHealthIssue,
  addHealthScore,
  addJournal,
  addTreatment,
  deleteHarvest,
  deleteHealthScore,
  deleteJournal,
  deleteTreatment,
  listHarvests,
  listHealthIssues,
  listHealthScores,
  patchHarvest,
  patchHealthIssue,
  patchHealthScore,
  patchJournal,
  resolveIssue,
  restoreJournal,
} from "./logs.js";
import { setRecovery } from "./recovery.js";
import {
  answerDrySuggestion,
  createPlantView,
  endPlant,
  getPlantView,
  listPlants,
  movePlant,
  patchPlant,
  setStage,
} from "./service.js";
import { plantTimeline } from "./timeline.js";

const IdParams = z.object({ id: z.uuid() });
const IssueParams = z.object({ id: z.uuid(), issueId: z.uuid() });
const EntryParams = z.object({ id: z.uuid(), entryId: z.uuid() });
const TreatmentParams = z.object({ id: z.uuid(), issueId: z.uuid(), entryId: z.uuid() });
const ImportBody = z.object({ text: z.string().max(500_000) });

export const plantRoutes: FastifyPluginAsyncZod = async (app) => {
  const { db } = app;
  const ctx = async () => ({ today: await todayFor(db, app.config) });

  app.get("/api/plants", { schema: { querystring: PlantQuerySchema } }, async (req) => listPlants(db, req.query));
  app.post("/api/plants/import/preview", { schema: { body: ImportBody } }, async (req) =>
    previewImport(db, req.body.text, await ctx()),
  );
  app.post("/api/plants/import", { schema: { body: ImportBody } }, async (req, reply) =>
    reply.code(201).send(await commitImport(db, req.body.text, await ctx())),
  );
  app.get("/api/plants/:id", { schema: { params: IdParams } }, async (req) => getPlantView(db, req.params.id));
  app.post("/api/plants", { schema: { body: PlantInputSchema } }, async (req, reply) =>
    reply.code(201).send(await createPlantView(db, req.body, await ctx())),
  );
  app.patch("/api/plants/:id", { schema: { params: IdParams, body: PlantPatchSchema } }, async (req) =>
    patchPlant(db, req.params.id, req.body),
  );
  app.post("/api/plants/:id/move", { schema: { params: IdParams, body: MoveSchema } }, async (req) =>
    movePlant(db, req.params.id, req.body.target, req.body.at),
  );
  app.post("/api/plants/:id/stage", { schema: { params: IdParams, body: StageSchema } }, async (req) =>
    setStage(db, req.params.id, req.body.stage, req.body.at),
  );
  app.post("/api/plants/:id/dry-level/accept", { schema: { params: IdParams } }, async (req) =>
    answerDrySuggestion(db, req.params.id, "accept"),
  );
  app.post("/api/plants/:id/dry-level/dismiss", { schema: { params: IdParams } }, async (req) =>
    answerDrySuggestion(db, req.params.id, "dismiss"),
  );
  app.post("/api/plants/:id/recovery", { schema: { params: IdParams, body: RecoveryInputSchema } }, async (req) =>
    db.transaction(async (tx) => {
      await setRecovery(tx, req.params.id, req.body);
      return getPlantView(tx, req.params.id);
    }),
  );
  app.get("/api/plants/:id/bring-back", { schema: { params: IdParams } }, async (req) =>
    bringBackOptions(app.db, req.params.id),
  );
  app.post("/api/plants/:id/bring-back", { schema: { params: IdParams, body: BringBackSchema } }, async (req) =>
    bringBackPlant(app.db, req.params.id, req.body, await timezoneFor(app.db, app.config)),
  );
  app.post("/api/plants/:id/end", { schema: { params: IdParams, body: EndSchema } }, async (req) =>
    endPlant(db, req.params.id, req.body),
  );

  // ---------------------------------------------------------------------------------- logs
  app.post("/api/plants/:id/harvests", { schema: { params: IdParams, body: HarvestInputSchema } }, async (req, reply) =>
    reply.code(201).send(await addHarvest(db, req.params.id, req.body, await timezoneFor(db, app.config))),
  );
  app.get("/api/plants/:id/harvests", { schema: { params: IdParams } }, async (req) =>
    listHarvests(db, req.params.id, await timezoneFor(db, app.config)),
  );

  app.post(
    "/api/plants/:id/health-issues",
    { schema: { params: IdParams, body: HealthIssueInputSchema } },
    async (req, reply) => reply.code(201).send(await addHealthIssue(db, req.params.id, req.body)),
  );
  app.get("/api/plants/:id/health-issues", { schema: { params: IdParams } }, async (req) =>
    listHealthIssues(db, req.params.id),
  );
  app.patch(
    "/api/plants/:id/health-issues/:issueId",
    { schema: { params: IssueParams, body: HealthIssuePatchSchema } },
    async (req) => patchHealthIssue(db, req.params.id, req.params.issueId, req.body),
  );
  app.post(
    "/api/plants/:id/health-issues/:issueId/treatments",
    { schema: { params: IssueParams, body: TreatmentInputSchema } },
    async (req, reply) => reply.code(201).send(await addTreatment(db, req.params.id, req.params.issueId, req.body)),
  );
  app.post(
    "/api/plants/:id/health-issues/:issueId/resolve",
    { schema: { params: IssueParams, body: ResolveSchema } },
    async (req) => resolveIssue(db, req.params.id, req.params.issueId, req.body.at),
  );

  app.post(
    "/api/plants/:id/health-scores",
    { schema: { params: IdParams, body: HealthScoreInputSchema } },
    async (req, reply) => reply.code(201).send(await addHealthScore(db, req.params.id, req.body)),
  );
  app.get("/api/plants/:id/health-scores", { schema: { params: IdParams } }, async (req) =>
    listHealthScores(db, req.params.id),
  );

  app.post("/api/plants/:id/journal", { schema: { params: IdParams, body: JournalInputSchema } }, async (req, reply) =>
    withIdempotency(db, req, reply, 201, (ex) => addJournal(ex, req.params.id, req.body)),
  );

  // Editing and deleting single entries (for mistakes). Plants themselves are never deleted.
  app.patch(
    "/api/plants/:id/harvests/:entryId",
    { schema: { params: EntryParams, body: HarvestPatchSchema } },
    async (req) => patchHarvest(db, req.params.id, req.params.entryId, req.body, await timezoneFor(db, app.config)),
  );
  app.patch(
    "/api/plants/:id/journal/:entryId",
    { schema: { params: EntryParams, body: JournalPatchSchema } },
    async (req) => patchJournal(db, req.params.id, req.params.entryId, req.body),
  );
  app.patch(
    "/api/plants/:id/health-scores/:entryId",
    { schema: { params: EntryParams, body: HealthScorePatchSchema } },
    async (req) => patchHealthScore(db, req.params.id, req.params.entryId, req.body),
  );
  app.delete("/api/plants/:id/harvests/:entryId", { schema: { params: EntryParams } }, async (req, reply) => {
    await deleteHarvest(db, req.params.id, req.params.entryId);
    return reply.code(204).send();
  });
  app.delete("/api/plants/:id/journal/:entryId", { schema: { params: EntryParams } }, async (req, reply) => {
    await deleteJournal(db, app.config.photoDir, req.params.id, req.params.entryId);
    return reply.code(204).send();
  });
  app.post("/api/plants/:id/journal/:entryId/restore", { schema: { params: EntryParams } }, async (req, reply) => {
    await restoreJournal(db, req.params.id, req.params.entryId);
    return reply.code(204).send();
  });
  app.delete("/api/plants/:id/health-scores/:entryId", { schema: { params: EntryParams } }, async (req, reply) => {
    await deleteHealthScore(db, req.params.id, req.params.entryId);
    return reply.code(204).send();
  });
  app.delete(
    "/api/plants/:id/health-issues/:issueId/treatments/:entryId",
    { schema: { params: TreatmentParams } },
    async (req, reply) => {
      await deleteTreatment(db, req.params.id, req.params.issueId, req.params.entryId);
      return reply.code(204).send();
    },
  );

  app.get("/api/plants/:id/timeline", { schema: { params: IdParams } }, async (req) =>
    plantTimeline(db, req.params.id, await timezoneFor(db, app.config)),
  );
};
