import { SpeciesInputSchema } from "@rhizel/shared";
import { eq } from "drizzle-orm";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { species } from "../db/schema.js";
import { HttpError, NotFoundError } from "../errors.js";
import { speciesHeat } from "../gear/heatRecord.js";
import { timezoneFor } from "../settings/service.js";
import { createSpecies, toApi, updateSpecies } from "./service.js";

const IdParams = z.object({ id: z.string() });

export const speciesRoutes: FastifyPluginAsyncZod = async (app) => {
  const find = async (id: string) => {
    const [row] = await app.db.select().from(species).where(eq(species.id, id));
    if (!row) throw new NotFoundError(`No species "${id}"`);
    return row;
  };

  app.get("/api/species", async () => {
    const rows = await app.db.select().from(species);
    return rows.map(toApi).sort((a, b) => a.names.common.localeCompare(b.names.common));
  });

  app.get("/api/species/:id", { schema: { params: IdParams } }, async (req) => toApi(await find(req.params.id)));

  app.get("/api/species/:id/heat", { schema: { params: IdParams } }, async (req) =>
    speciesHeat(app.db, req.params.id, await timezoneFor(app.db, app.config)),
  );

  app.post("/api/species", { schema: { body: SpeciesInputSchema } }, async (req, reply) =>
    reply.code(201).send(await createSpecies(app.db, req.body)),
  );

  app.put("/api/species/:id", { schema: { params: IdParams, body: SpeciesInputSchema } }, async (req) => {
    if (req.body.id !== req.params.id) {
      throw new HttpError(400, "invalid_input", "The id in the body must match the URL");
    }
    return updateSpecies(app.db, req.body);
  });
};
