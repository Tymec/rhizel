import { EnvReadingInputSchema, EnvReadingQuerySchema, LightQuerySchema } from "@rhizel/shared";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { withIdempotency } from "../offline/idempotency.js";
import { lightOf } from "./light.js";
import { createEnvReading, deleteEnvReading, listEnvReadings } from "./readings.js";

const IdParams = z.object({ id: z.uuid() });

export const envRoutes: FastifyPluginAsyncZod = async (app) => {
  const { db } = app;
  app.post("/api/env-readings", { schema: { body: EnvReadingInputSchema } }, async (req, reply) =>
    withIdempotency(db, req, reply, 201, (ex) => createEnvReading(ex, req.body), { at: req.body.time }),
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
