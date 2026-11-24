import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import type { Db, Executor } from "./client.js";

/** server/drizzle, from both src/db and dist/db. */
const MIGRATIONS_DIR = fileURLToPath(new URL("../../drizzle", import.meta.url));

export async function runMigrations(db: Db): Promise<void> {
  await migrate(db, { migrationsFolder: MIGRATIONS_DIR });
}

export type JournalEntry = { idx: number; tag: string; when: number };

let journal: JournalEntry[] | undefined;
/** drizzle/meta/_journal.json: every migration this build has, oldest first. */
export function migrationJournal(): JournalEntry[] {
  journal ??= (
    JSON.parse(readFileSync(join(MIGRATIONS_DIR, "meta", "_journal.json"), "utf8")) as { entries: JournalEntry[] }
  ).entries.map(({ idx, tag, when }) => ({ idx, tag, when }));
  return journal;
}

/** Index of the newest migration applied to this database; -1 when none is. */
export async function currentMigration(db: Executor): Promise<number> {
  const rows = (await db.execute(
    sql`SELECT max(created_at)::text AS newest FROM drizzle.__drizzle_migrations`,
  )) as unknown as { newest: string | null }[];
  const newest = rows[0]?.newest;
  if (newest == null) return -1;
  const entry = migrationJournal().find((e) => String(e.when) === newest);
  if (!entry) throw new Error(`Applied migration ${newest} isn't in this build's journal`);
  return entry.idx;
}
