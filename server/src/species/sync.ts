import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { type Species, SpeciesSchema } from "@rhizel/shared";
import { eq } from "drizzle-orm";
import { parse } from "yaml";
import { SPECIES_SYNC, withActor } from "../activity/context.js";
import { record } from "../activity/record.js";
import type { Db, Executor } from "../db/client.js";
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
      const filled = await fillFrom(tx, files);
      if (counts.inserted || counts.updated || filled)
        await record(tx, {
          action: "species.sync",
          data: { added: counts.inserted, updated: counts.updated, ...(filled ? { filled } : {}) },
        });
    }),
  );
  return counts;
}

/**
 * Add-only: gives built-in species the files' seed life, "not grown for harvest" and what to do after sprouting, when
 * their stored document has no such key (edited before the key existed, or restored from an older backup). A cleared
 * value (null) stays cleared. Returns rows filled.
 */
async function fillFrom(tx: Executor, files: BuiltinFile[]): Promise<number> {
  let filled = 0;
  for (const { data } of files) {
    const wanted: Record<string, unknown> = {};
    if (data.seed_life_years != null) wanted.seed_life_years = data.seed_life_years;
    if (data.harvest === false) wanted.harvest = false;
    if (data.after_sprouting) wanted.after_sprouting = data.after_sprouting;
    if (Object.keys(wanted).length === 0) continue;
    const [row] = await tx.select().from(species).where(eq(species.id, data.id));
    if (row?.source !== "builtin") continue;
    const stored = row.data as Record<string, unknown>;
    const missing = Object.fromEntries(Object.entries(wanted).filter(([key]) => !(key in stored)));
    if (Object.keys(missing).length === 0) continue;
    await tx
      .update(species)
      .set({ data: { ...stored, ...missing } })
      .where(eq(species.id, data.id));
    filled++;
  }
  return filled;
}

/** fillFrom for callers outside the sync (restore runs it after putting species back). */
export async function fillMissingKeys(tx: Executor, dir: string): Promise<number> {
  return fillFrom(tx, await readBuiltinFiles(dir));
}
