import { EnvReadingInputSchema, EnvReadingQuerySchema, LightQuerySchema } from "@rhizel/shared";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { lightOf } from "./light.js";
import { createEnvReading, deleteEnvReading, listEnvReadings } from "./readings.js";

const IdParams = z.object({ id: z.uuid() });

export const envRoutes: FastifyPluginAsyncZod = async (app) => {
  const { db } = app;
  app.post("/api/env-readings", { schema: { body: EnvReadingInputSchema } }, async (req, reply) =>
    reply.code(201).send(await createEnvReading(db, req.body)),
  );
  app.get("/api/env-readings", { schema: { querystring: EnvReadingQuerySchema } }, async (req) =>
    listEnvReadings(db, req.query),
  );
  app.get("/api/light", { schema: { querystring: LightQuerySchema } }, async (req) => lightOf(db, req.query));
  app.delete("/api/env-readings/:id", { schema: { params: IdParams } }, async (req, reply) => {
    await deleteEnvReading(db, req.params.id);
    return reply.code(204).send();
  });
};
