import { type Species, SpeciesInputSchema, type SpeciesView } from "@hydrocore/shared";
import { eq } from "drizzle-orm";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { record } from "../activity/record.js";
import { species } from "../db/schema.js";
import { ConflictError, HttpError, NotFoundError } from "../errors.js";

type Row = typeof species.$inferSelect;
const toApi = (row: Row): SpeciesView => ({
  ...(row.data as Species),
  icon: (row.data as Partial<Species>).icon ?? "seedling",
  source: row.source as SpeciesView["source"],
  edited: row.editedAt !== null,
});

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
    const row = await app.db.transaction(async (tx) => {
      const inserted = await tx
        .insert(species)
        .values({ id: req.body.id, source: "user", data: req.body })
        .onConflictDoNothing()
        .returning();
      if (inserted.length === 0) throw new ConflictError(`A species with id "${req.body.id}" already exists`);
      await record(tx, {
        action: "species.create",
        target: { type: "species", id: req.body.id, label: req.body.names.common },
      });
      return inserted[0]!;
    });
    return reply.code(201).send(toApi(row));
  });

  app.put("/api/species/:id", { schema: { params: IdParams, body: SpeciesInputSchema } }, async (req) => {
    if (req.body.id !== req.params.id) {
      throw new HttpError(400, "invalid_input", "The id in the body must match the URL");
    }
    const old = await find(req.params.id);
    return app.db.transaction(async (tx) => {
      const [row] = await tx
        .update(species)
        .set({ data: req.body, editedAt: new Date() })
        .where(eq(species.id, req.params.id))
        .returning();
      const before = old.data as Record<string, unknown>;
      const after = req.body as Record<string, unknown>;
      const fields = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(
        (k) => JSON.stringify(before[k]) !== JSON.stringify(after[k]),
      );
      if (fields.length)
        await record(tx, {
          action: "species.update",
          target: { type: "species", id: req.params.id, label: req.body.names.common },
          data: { fields },
        });
      return toApi(row!);
    });
  });
};
