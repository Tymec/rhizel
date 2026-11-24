import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { type Species, SpeciesSchema } from "@hydrocore/shared";
import { eq } from "drizzle-orm";
import { parse } from "yaml";
import { SPECIES_SYNC, withActor } from "../activity/context.js";
import { record } from "../activity/record.js";
import type { Db } from "../db/client.js";
import { species } from "../db/schema.js";

type BuiltinFile = { file: string; hash: string; data: Species };

async function readBuiltinFiles(dir: string): Promise<BuiltinFile[]> {
  const names = (await readdir(dir)).filter((f) => f.endsWith(".yaml")).sort();
  const files: BuiltinFile[] = [];
  for (const file of names) {
    const bytes = await readFile(join(dir, file));
    let raw: unknown;
    try {
      raw = parse(bytes.toString("utf8"));
    } catch (err) {
      throw new Error(`Species file ${file}: invalid YAML: ${(err as Error).message}`);
    }
    const result = SpeciesSchema.safeParse(raw);
    if (!result.success) {
      const issues = result.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; ");
      throw new Error(`Species file ${file}: ${issues}`);
    }
    if (result.data.id !== basename(file, ".yaml")) {
      throw new Error(`Species file ${file}: id "${result.data.id}" must match the file name`);
    }
    files.push({ file, hash: createHash("sha256").update(bytes).digest("hex"), data: result.data });
  }
  return files;
}

/**
 * Upserts builtin species from data/species/*.yaml. A row is updated only when its file changed and
 * the user never edited it; user species are never touched. All files are validated before any write.
 */
export async function syncBuiltinSpecies(
  db: Db,
  dir: string,
): Promise<{ inserted: number; updated: number; skipped: number }> {
  const files = await readBuiltinFiles(dir);
  const counts = { inserted: 0, updated: 0, skipped: 0 };

  await withActor(SPECIES_SYNC, () =>
    db.transaction(async (tx) => {
      for (const { hash, data } of files) {
        const [row] = await tx.select().from(species).where(eq(species.id, data.id));
        if (!row) {
          await tx.insert(species).values({ id: data.id, source: "builtin", data, fileHash: hash });
          counts.inserted++;
        } else if (row.source !== "builtin" || row.editedAt !== null || row.fileHash === hash) {
          counts.skipped++;
        } else {
          await tx.update(species).set({ data, fileHash: hash }).where(eq(species.id, data.id));
          counts.updated++;
        }
      }
      if (counts.inserted || counts.updated)
        await record(tx, { action: "species.sync", data: { added: counts.inserted, updated: counts.updated } });
    }),
  );
  return counts;
}
