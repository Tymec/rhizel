import type { Species, SpeciesInput, SpeciesView } from "@rhizel/shared";
import { eq } from "drizzle-orm";
import { record } from "../activity/record.js";
import { aliasChanges, aliasPatch, assertAliases } from "../aliases.js";
import { settleHeatTasks } from "../care/heatTasks.js";
import { clockNow } from "../clock.js";
import type { Db } from "../db/client.js";
import { species } from "../db/schema.js";
import { ConflictError, NotFoundError } from "../errors.js";

type Row = typeof species.$inferSelect;

export const toApi = (row: Row): SpeciesView => ({
  ...(row.data as Species),
  aliases: row.aliases,
  icon: (row.data as Partial<Species>).icon ?? "seedling",
  source: row.source as SpeciesView["source"],
  edited: row.editedAt !== null,
});

/** A user species (the app's Add species page and the MCP tool). */
export async function createSpecies(db: Db, body: SpeciesInput): Promise<SpeciesView> {
  // Aliases sit beside the species document, never inside it (a sync rewrites the document).
  const { aliases, ...input } = body;
  const row = await db.transaction(async (tx) => {
    const inserted = await tx
      .insert(species)
      .values({
        id: input.id,
        source: "user",
        data: input,
        aliases: assertAliases(input.names.common, aliases),
      })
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

/** Replaces a species document (builtin ones are marked edited, so the file sync leaves them alone). */
export async function updateSpecies(db: Db, body: SpeciesInput): Promise<SpeciesView> {
  const { aliases, ...input } = body;
  return db.transaction(async (tx) => {
    const [old] = await tx.select().from(species).where(eq(species.id, input.id)).for("update");
    if (!old) throw new NotFoundError(`No species "${input.id}"`);
    const prev = old.data as Record<string, unknown>;
    // Left out = keep (an older client or assistant that doesn't know the field); null = cleared on purpose.
    const data = { ...input };
    for (const key of ["seed_life_years", "harvest", "after_sprouting"] as const)
      if (!(key in input) && key in prev) Object.assign(data, { [key]: prev[key] });
    const [row] = await tx
      .update(species)
      .set({ data, aliases: aliasPatch(old.aliases, aliases, input.names.common), editedAt: clockNow() })
      .where(eq(species.id, input.id))
      .returning();
    const before = old.data as Record<string, unknown>;
    const after = data as Record<string, unknown>;
    const fields = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(
      (k) => JSON.stringify(before[k]) !== JSON.stringify(after[k]),
    );
    const aliasDiff = aliasChanges(old.aliases, row!.aliases);
    if (aliasDiff) fields.push("aliases");
    if (fields.length)
      await record(tx, {
        action: "species.update",
        target: { type: "species", id: input.id, label: input.names.common },
        data: { fields },
      });
    if (fields.includes("after_sprouting")) await settleHeatTasks(tx);
    return toApi(row!);
  });
}

export async function getSpecies(db: Db, id: string): Promise<SpeciesView> {
  const [row] = await db.select().from(species).where(eq(species.id, id));
  if (!row) throw new NotFoundError(`No species "${id}"`);
  return toApi(row);
}
