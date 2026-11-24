import type { Species, SpeciesInput, SpeciesView } from "@rhizel/shared";
import { record } from "../activity/record.js";
import type { Db } from "../db/client.js";
import { species } from "../db/schema.js";
import { ConflictError } from "../errors.js";

type Row = typeof species.$inferSelect;

export const toApi = (row: Row): SpeciesView => ({
  ...(row.data as Species),
  icon: (row.data as Partial<Species>).icon ?? "seedling",
  source: row.source as SpeciesView["source"],
  edited: row.editedAt !== null,
});

/** A user species (the app's Add species page and the MCP tool). */
export async function createSpecies(db: Db, input: SpeciesInput): Promise<SpeciesView> {
  const row = await db.transaction(async (tx) => {
    const inserted = await tx
      .insert(species)
      .values({ id: input.id, source: "user", data: input })
      .onConflictDoNothing()
      .returning();
    if (inserted.length === 0) throw new ConflictError(`A species with id "${input.id}" already exists`);
    await record(tx, {
      action: "species.create",
      target: { type: "species", id: input.id, label: input.names.common },
    });
    return inserted[0]!;
  });
  return toApi(row);
}
