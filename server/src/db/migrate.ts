import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { sql } from "drizzle-orm";
import { readMigrationFiles } from "drizzle-orm/migrator";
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

/**
 * Applies migrations `from`…`to` (journal indexes, inclusive) inside `tx` and records each exactly as Drizzle's
 * migrator does (sha256 of the file, the journal's `when`), so a later runMigrations sees them as applied.
 */
export async function applyMigrations(tx: Executor, from: number, to: number): Promise<void> {
  const files = readMigrationFiles({ migrationsFolder: MIGRATIONS_DIR });
  await tx.execute(sql`CREATE SCHEMA IF NOT EXISTS drizzle`);
  await tx.execute(
    sql`CREATE TABLE IF NOT EXISTS drizzle.__drizzle_migrations (id SERIAL PRIMARY KEY, hash text NOT NULL, created_at bigint)`,
  );
  for (let i = from; i <= to; i++) {
    const m = files[i];
    if (!m) throw new Error(`No migration ${i} in this build`);
    for (const stmt of m.sql) if (stmt.trim()) await tx.execute(sql.raw(stmt));
    await tx.execute(
      sql`INSERT INTO drizzle.__drizzle_migrations (hash, created_at) VALUES (${m.hash}, ${m.folderMillis})`,
    );
  }
}

/**
 * Drops everything the migrations made in `public` (tables, views, sequences, functions, types), leaving extension
 * objects alone, and forgets every applied migration. Only for a restore, inside its transaction.
 */
export async function dropAppSchema(tx: Executor): Promise<void> {
  const notExtension = (oid: string) =>
    `NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = ${oid} AND d.deptype = 'e')`;
  const statements = (await tx.execute(
    sql.raw(`
      SELECT format('DROP %s IF EXISTS %I.%I CASCADE',
               CASE c.relkind WHEN 'v' THEN 'VIEW' WHEN 'm' THEN 'MATERIALIZED VIEW' WHEN 'S' THEN 'SEQUENCE'
                              ELSE 'TABLE' END, n.nspname, c.relname) AS stmt
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'v', 'm', 'S') AND ${notExtension("c.oid")}
      UNION ALL
      SELECT format('DROP FUNCTION IF EXISTS %s CASCADE', p.oid::regprocedure)
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public' AND ${notExtension("p.oid")}
      UNION ALL
      SELECT format('DROP TYPE IF EXISTS %I.%I CASCADE', n.nspname, t.typname)
      FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
      WHERE n.nspname = 'public' AND t.typtype IN ('e', 'd') AND ${notExtension("t.oid")}`),
  )) as unknown as { stmt: string }[];
  for (const { stmt } of statements) await tx.execute(sql.raw(stmt));
  await tx.execute(sql`DELETE FROM drizzle.__drizzle_migrations`);
}
