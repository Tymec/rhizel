import { type Species, SpeciesInputSchema } from "@hydrocore/shared";
import { eq } from "drizzle-orm";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { species } from "../db/schema.js";
import { ConflictError, HttpError, NotFoundError } from "../errors.js";

type Row = typeof species.$inferSelect;
const toApi = (row: Row) => ({ ...(row.data as Species), icon: (row.data as Partial<Species>).icon ?? "seedling", source: row.source, edited: row.editedAt !== null });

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

  app.post("/api/species", { schema: { body: SpeciesInputSchema } }, async (req, reply) => {
    const inserted = await app.db
      .insert(species)
      .values({ id: req.body.id, source: "user", data: req.body })
      .onConflictDoNothing()
      .returning();
    if (inserted.length === 0) throw new ConflictError(`A species with id "${req.body.id}" already exists`);
    return reply.code(201).send(toApi(inserted[0]!));
  });

  app.put("/api/species/:id", { schema: { params: IdParams, body: SpeciesInputSchema } }, async (req) => {
    if (req.body.id !== req.params.id) {
      throw new HttpError(400, "invalid_input", "The id in the body must match the URL");
    }
    await find(req.params.id);
    const [row] = await app.db
      .update(species)
      .set({ data: req.body, editedAt: new Date() })
      .where(eq(species.id, req.params.id))
      .returning();
    return toApi(row!);
  });
};
