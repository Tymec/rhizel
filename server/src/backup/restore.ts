import { randomUUID } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, readdir, rename, rm } from "node:fs/promises";
import { basename, dirname, join, posix } from "node:path";
import { pipeline } from "node:stream/promises";
import { createGunzip } from "node:zlib";
import { type BackupManifest, BackupManifestSchema, type RestoreReport, type SetUpAgain } from "@rhizel/shared";
import { eq, isNull, ne, sql } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import * as tar from "tar-stream";
import { record } from "../activity/record.js";
import type { Config } from "../config.js";
import type { Db, Executor } from "../db/client.js";
import { currentMigration } from "../db/migrate.js";
import * as s from "../db/schema.js";
import { ConflictError, HttpError } from "../errors.js";
import { DATA_ENTRY, MANIFEST_ENTRY, PHOTOS_PREFIX } from "./archive.js";
import { BACKUP_TABLES, type BackupData, columnsOf } from "./data.js";
import type { BackupLock } from "./lock.js";

/** Tables whose rows don't make a Rhizel "used": settings, activity, and species (built-in ones are checked apart). */
const NOT_GROWER_DATA = new Set(["settings", "activity", "species"]);

/**
 * No grower data yet, so a backup may be restored here. Built-in species (synced at every start), settings,
 * notification channels, keys, push devices and activity don't count (design: backup & restore).
 */
export async function isEmpty(db: Executor): Promise<boolean> {
  const [own] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(s.species)
    .where(ne(s.species.source, "builtin"));
  if (own!.n > 0) return false;
  for (const [name, src] of Object.entries(BACKUP_TABLES)) {
    if (NOT_GROWER_DATA.has(name)) continue;
    const rows = await db.select({ one: sql`1` }).from(src.table).limit(1);
    if (rows.length) return false;
  }
  return true;
}

export const RESTORE_MESSAGES = {
  notBackup: "This isn't a Rhizel backup.",
  damaged: "The backup file is damaged or incomplete.",
  notEmpty: "This Rhizel already has data. Restoring works on an empty Rhizel.",
  newer: (version: string) => `This backup was made by a newer Rhizel (${version}). Update this one first.`,
  unknownColumn: (table: string, column: string) =>
    `The backup has ${table}.${column}, which this Rhizel doesn't know. Update this one first.`,
};

const notBackup = () => new HttpError(400, "invalid_input", RESTORE_MESSAGES.notBackup);
const MAX_MANIFEST = 1024 * 1024;

async function readAll(stream: AsyncIterable<unknown>, max = Number.POSITIVE_INFINITY): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of stream) {
    size += (c as Buffer).length;
    if (size > max) throw notBackup();
    chunks.push(c as Buffer);
  }
  return Buffer.concat(chunks);
}

/** A tar entry's path under photos/, or null when it would leave the folder. */
function photoPath(name: string): string | null {
  if (!name.startsWith(PHOTOS_PREFIX)) return null;
  const rel = name.slice(PHOTOS_PREFIX.length);
  if (!rel || rel.includes("\\") || rel.includes("\0") || posix.isAbsolute(rel)) return null;
  if (rel.split("/").some((seg) => seg === "" || seg === "." || seg === "..")) return null;
  return rel;
}

export type ReadBackup = { manifest: BackupManifest; data: BackupData; photos: string[] };

/**
 * Reads a backup: the manifest (first), the data (second) and the photo files, extracted into `scratch`. Anything
 * else (another entry, a link, a path leaving photos/) refuses the whole file before a row is written.
 */
export async function readBackup(file: string, scratch: string): Promise<ReadBackup> {
  let manifest: BackupManifest | undefined;
  let data: BackupData | undefined;
  const photos: string[] = [];
  let index = 0;

  const extract = tar.extract();
  extract.on("entry", (header, stream, next) => {
    const at = index++;
    const handle = async () => {
      if (header.type !== "file") throw notBackup();
      if (at === 0) {
        if (header.name !== MANIFEST_ENTRY) throw notBackup();
        const parsed = BackupManifestSchema.safeParse(JSON.parse((await readAll(stream, MAX_MANIFEST)).toString()));
        if (!parsed.success) throw notBackup();
        manifest = parsed.data;
        return;
      }
      if (at === 1) {
        if (header.name !== DATA_ENTRY) throw notBackup();
        const body = JSON.parse((await readAll(stream)).toString()) as { tables?: unknown };
        if (!body.tables || typeof body.tables !== "object") throw notBackup();
        data = body.tables as BackupData;
        return;
      }
      const rel = photoPath(header.name);
      if (!rel) throw notBackup();
      const dest = join(scratch, rel);
      await mkdir(dirname(dest), { recursive: true });
      await pipeline(stream, createWriteStream(dest));
      photos.push(rel);
    };
    handle().then(
      () => next(),
      (err: unknown) => {
        stream.resume();
        extract.destroy(err instanceof SyntaxError ? notBackup() : (err as Error));
      },
    );
  });

  try {
    await pipeline(createReadStream(file), createGunzip(), extract);
  } catch (err) {
    if (err instanceof HttpError) throw err;
    const e = err as NodeJS.ErrnoException;
    if (e.code === "Z_BUF_ERROR" || /unexpected end/i.test(e.message ?? ""))
      throw new HttpError(400, "invalid_input", RESTORE_MESSAGES.damaged);
    throw notBackup();
  }
  if (!manifest || !data) throw notBackup();
  return { manifest, data, photos };
}

/** A backup row (database column names, JSON values) as a Drizzle insert row. */
function toInsert(table: PgTable, name: string, row: Record<string, unknown>): Record<string, unknown> {
  const cols = new Map(columnsOf(table).map((c) => [c.name, c]));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) {
    const c = cols.get(k);
    if (!c) throw new HttpError(400, "invalid_input", RESTORE_MESSAGES.unknownColumn(name, k));
    out[c.key] = c.column.dataType === "date" && v != null ? new Date(v as string) : v;
  }
  return out;
}

/** Parents before their children (plant.parent_plant_id points into the same table). */
function parentsFirst(rows: Record<string, unknown>[]): Record<string, unknown>[] {
  const byId = new Map(rows.map((r) => [r.id, r]));
  const done = new Set<unknown>();
  const out: Record<string, unknown>[] = [];
  const visit = (r: Record<string, unknown>, depth = 0) => {
    if (done.has(r.id) || depth > rows.length) return;
    const parent = byId.get(r.parent_plant_id);
    if (parent) visit(parent, depth + 1);
    done.add(r.id);
    out.push(r);
  };
  for (const r of rows) visit(r);
  return out;
}

const BATCH = 200;
/** Tables restored over what this Rhizel already has (built-in species, its default settings). */
const UPSERT: Record<string, PgTable> = { species: s.species, settings: s.setting };

/** Inserts every backed-up table, in order. Returns rows per table. */
async function insertAll(tx: Executor, data: BackupData): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  for (const [name, src] of Object.entries(BACKUP_TABLES)) {
    let rows = data[name] ?? [];
    if (name === "plants") rows = parentsFirst(rows);
    const values = rows.map((r) => toInsert(src.table, name, r));
    const cols = columnsOf(src.table);
    const pk = name === "settings" ? "key" : "id";
    for (let i = 0; i < values.length; i += BATCH) {
      const chunk = values.slice(i, i + BATCH);
      if (UPSERT[name]) {
        const set = Object.fromEntries(
          cols.filter((c) => c.name !== pk).map((c) => [c.key, sql.raw(`excluded."${c.name}"`)]),
        );
        const target = cols.find((c) => c.name === pk)!.column;
        await tx.insert(src.table).values(chunk).onConflictDoUpdate({ target, set });
      } else await tx.insert(src.table).values(chunk);
    }
    counts[name] = values.length;
  }
  return counts;
}

/** What a backup never holds and this Rhizel doesn't have yet. */
async function setUpAgain(tx: Executor): Promise<SetUpAgain[]> {
  const out: SetUpAgain[] = [];
  if (!(await tx.select({ id: s.notifyTarget.id }).from(s.notifyTarget).limit(1)).length) out.push("channels");
  if (!(await tx.select({ id: s.pushDevice.id }).from(s.pushDevice).limit(1)).length) out.push("push");
  const [hb] = await tx.select().from(s.setting).where(eq(s.setting.key, "heartbeat"));
  if (!(hb?.value as { url?: string } | undefined)?.url) out.push("heartbeat");
  const keys = await tx.select({ id: s.accessKey.id }).from(s.accessKey).where(isNull(s.accessKey.revokedAt)).limit(1);
  if (!keys.length) out.push("keys");
  return out;
}

async function moveTree(from: string, to: string) {
  for (const rel of await readdir(from, { recursive: true, withFileTypes: true })) {
    if (!rel.isFile()) continue;
    const src = join(rel.parentPath, rel.name);
    const dest = join(to, src.slice(from.length + 1));
    await mkdir(dirname(dest), { recursive: true });
    await rename(src, dest);
  }
}

/**
 * Restores a backup into this (empty) Rhizel, all or nothing: every row in one transaction, then the photos moved
 * into place. Needs an actor in context. Throws 400 for a bad file, 409 for a Rhizel with data or a newer backup.
 */
export async function restoreBackup(db: Db, config: Config, lock: BackupLock, file: string): Promise<RestoreReport> {
  return lock.run("restore", async () => {
    if (!(await isEmpty(db))) throw new ConflictError(RESTORE_MESSAGES.notEmpty);
    const scratch = join(config.photoDir, `.restore-${randomUUID()}`);
    await mkdir(scratch, { recursive: true });
    try {
      const { manifest, data } = await readBackup(file, scratch);
      const current = await currentMigration(db);
      if (manifest.migration > current) throw new ConflictError(RESTORE_MESSAGES.newer(manifest.version));
      if (manifest.migration < current)
        throw new HttpError(400, "invalid_input", "Restoring a backup from an older Rhizel isn't possible yet.");

      const { counts, missing } = await db.transaction(async (tx) => {
        if (!(await isEmpty(tx))) throw new ConflictError(RESTORE_MESSAGES.notEmpty);
        const counts = await insertAll(tx, data);
        const missing = await setUpAgain(tx);
        await record(tx, {
          action: "backup.restore",
          data: { file: basename(file), version: manifest.version, made: manifest.created_at, counts },
        });
        return { counts, missing };
      });
      await moveTree(scratch, config.photoDir);
      return { from: manifest, counts, missing_photos: manifest.missing_photos, set_up_again: missing };
    } finally {
      await rm(scratch, { recursive: true, force: true });
    }
  });
}
