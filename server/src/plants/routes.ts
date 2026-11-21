import { EndSchema, MoveSchema, PlantInputSchema, PlantPatchSchema, PlantQuerySchema, StageSchema } from "@hydrocore/shared";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { createPlantView, endPlant, getPlantView, listPlants, movePlant, patchPlant, setStage, todayIn } from "./service.js";

const IdParams = z.object({ id: z.uuid() });

export const plantRoutes: FastifyPluginAsyncZod = async (app) => {
  const { db } = app;
  const ctx = () => ({ today: todayIn(app.config.timezone) });

  app.get("/api/plants", { schema: { querystring: PlantQuerySchema } }, async (req) => listPlants(db, req.query));
  app.get("/api/plants/:id", { schema: { params: IdParams } }, async (req) => getPlantView(db, req.params.id));
  app.post("/api/plants", { schema: { body: PlantInputSchema } }, async (req, reply) => reply.code(201).send(await createPlantView(db, req.body, ctx())));
  app.patch("/api/plants/:id", { schema: { params: IdParams, body: PlantPatchSchema } }, async (req) => patchPlant(db, req.params.id, req.body));
  app.post("/api/plants/:id/move", { schema: { params: IdParams, body: MoveSchema } }, async (req) =>
    movePlant(db, req.params.id, req.body.target, req.body.at),
  );
  app.post("/api/plants/:id/stage", { schema: { params: IdParams, body: StageSchema } }, async (req) =>
    setStage(db, req.params.id, req.body.stage, req.body.at),
  );
  app.post("/api/plants/:id/end", { schema: { params: IdParams, body: EndSchema } }, async (req) => endPlant(db, req.params.id, req.body));
};
