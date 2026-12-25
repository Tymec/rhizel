import { randomUUID } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, readdir, rename, rm } from "node:fs/promises";
import { basename, dirname, join, posix } from "node:path";
import { pipeline } from "node:stream/promises";
import { createGunzip } from "node:zlib";
import {
  BACKUP_SETTING_KEYS,
  type BackupManifest,
  BackupManifestSchema,
  CAMERA_LOGIN_KINDS,
  CameraOptionsSchema,
  cameraUrlProblem,
  liveUrlProblem,
  type RestoreReport,
  type SetUpAgain,
  validateExtPrefix,
  validateExtTopic,
} from "@rhizel/shared";
import { eq, getTableName, isNull, ne, sql } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import * as tar from "tar-stream";
import { z } from "zod";
import { record } from "../activity/record.js";
import { isStillFile } from "../cameras/stills.js";
import { clockNow } from "../clock.js";
import type { Config } from "../config.js";
import type { Db, Executor } from "../db/client.js";
import { applyMigrations, currentMigration, dropAppSchema } from "../db/migrate.js";
import * as s from "../db/schema.js";
import { ConflictError, HttpError } from "../errors.js";
import { rollUpExternal } from "../external/rollups.js";
import { rollUp } from "../ingest/rollups.js";
import { fillMissingKeys } from "../species/sync.js";
import { DATA_ENTRY, MANIFEST_ENTRY, PHOTOS_PREFIX } from "./archive.js";
import { BACKUP_TABLES, type BackupData } from "./data.js";
import type { BackupLock } from "./lock.js";

/** Tables whose rows don't make a Rhizel "used": settings, activity, and species (built-in ones are checked apart). */
// Node rows appear on their own as soon as a node connects (a waiting node and its values); bindings mean the
// grower attached one, so they count.
const NOT_GROWER_DATA = new Set([
  "settings",
  "feedback",
  "activity",
  "species",
  "nodes",
  "entities",
  "node_configs",
  "node_events",
  "samples",
  "samples_hourly",
  "calibrations",
  // Alerts appear on their own too (the broker unreachable on a new install, a simulated node).
  "alerts",
  // Device values outlive a deleted device on the place they were stored under; its device was the grower's data.
  "ext_samples",
  "ext_samples_hourly",
]);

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
  disk: (code: string) =>
    `The backup couldn't be unpacked here (${code}). Check the photos disk has room and the app can write to it.`,
  badRow: (table: string) => `The backup has a row this Rhizel can't take (${table}).`,
  unknownColumn: (table: string, column: string) =>
    `The backup has ${table}.${column}, which this Rhizel doesn't know. Update this one first.`,
};

const notBackup = () => new HttpError(400, "invalid_input", RESTORE_MESSAGES.notBackup);
const MAX_MANIFEST = 1024 * 1024;

const tooBigData = () =>
  new HttpError(413, "too_large", "The backup's data is bigger than this Rhizel can read at once.");

async function readAll(
  stream: AsyncIterable<unknown>,
  max = Number.POSITIVE_INFINITY,
  tooBig: () => Error = notBackup,
): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of stream) {
    size += (c as Buffer).length;
    if (size > max) throw tooBig();
    chunks.push(c as Buffer);
  }
  return Buffer.concat(chunks);
}

/** A relative path that stays inside the folder it's joined to: no "..", ".", empty segments, "\\" or NUL. */
function isSafeRelPath(rel: unknown): rel is string {
  if (typeof rel !== "string" || !rel || rel.includes("\\") || rel.includes("\0") || posix.isAbsolute(rel))
    return false;
  return !rel.split("/").some((seg) => seg === "" || seg === "." || seg === "..");
}

/** A tar entry's path under photos/, or null when it would leave the folder. */
function photoPath(name: string): string | null {
  if (!name.startsWith(PHOTOS_PREFIX)) return null;
  const rel = name.slice(PHOTOS_PREFIX.length);
  return isSafeRelPath(rel) ? rel : null;
}

/** A feedback row's screenshot and thumbnail: in feedback/, named by the row's id (as the feedback routes write them). */
const FEEDBACK_FILE = /^feedback\/([0-9a-f-]{36})(\.png|\.thumb\.webp)$/;
/** The id of the feedback row a photos-folder path belongs to, or null when it isn't a feedback file. */
const feedbackFileId = (rel: string): string | null => FEEDBACK_FILE.exec(rel)?.[1] ?? null;

/** null/undefined, or exactly this row's own file of that kind (so it can't name a grower's photo). */
function isOwnFeedbackFile(v: unknown, id: unknown, ext: ".png" | ".thumb.webp"): boolean {
  if (v === null || v === undefined) return true;
  if (typeof v !== "string" || typeof id !== "string") return false;
  const m = FEEDBACK_FILE.exec(v);
  return !!m && m[1] === id && m[2] === ext;
}

/**
 * External devices' topics and logins' prefixes pass the same checks as the app's (a hand-edited backup can't
 * subscribe to Rhizel's own topics or grant them); the database checks only part of them.
 */
function externalValid(tables: BackupData): boolean {
  const devices = tables.ext_devices ?? [];
  if (!devices.every((d) => typeof d.topic === "string" && validateExtTopic(d.topic) === null)) return false;
  return (tables.ext_logins ?? []).every(
    (l) =>
      Array.isArray(l.prefixes) &&
      l.prefixes.every((p: unknown) => typeof p === "string" && validateExtPrefix(p) === null),
  );
}

/** A camera's options, named as its columns; an older backup has none or some. Its page link is shown as a link. */
const StoredOptions = z.object(CameraOptionsSchema.partial().shape);
/** A camera's address is asked for pictures later, so it passes the same check as a typed one. */
const camerasValid = (tables: BackupData): boolean =>
  (tables.cameras ?? []).every(
    (c) =>
      typeof c.url === "string" &&
      cameraUrlProblem(c.url) === null &&
      // Backups from before live video don't have it.
      (c.live_url == null || (typeof c.live_url === "string" && liveUrlProblem(c.live_url) === null)) &&
      (CAMERA_LOGIN_KINDS as readonly unknown[]).includes(c.login_kind) &&
      StoredOptions.safeParse(c).success,
  );

/** A timelapse picture's row names its own file, never a grower's photo: thinning deletes these. */
const stillsValid = (tables: BackupData): boolean =>
  (tables.camera_stills ?? []).every((r) => isStillFile(r.file, r.id));

/** Every product has a container, and every use sits on a container of its own product. */
function gearConsistent(tables: BackupData): boolean {
  const containerOf = new Map((tables.product_containers ?? []).map((c) => [c.id, c.product_id]));
  const withContainer = new Set(containerOf.values());
  if (!(tables.products ?? []).every((p) => withContainer.has(p.id))) return false;
  return (tables.product_uses ?? []).every((u) => containerOf.get(u.container_id) === u.product_id);
}

export type ReadBackup = { manifest: BackupManifest; data: BackupData; photos: string[] };

/**
 * Reads a backup: the manifest (first), the data (second) and the photo files, extracted into `scratch`. Anything
 * else (another entry, a link, a path leaving photos/) refuses the whole file before a row is written.
 */
/** data.json is parsed whole; V8 can't hold a much bigger string anyway. */
const MAX_DATA_BYTES = 512 * 1024 * 1024;

export async function readBackup(
  file: string,
  scratch: string,
  opts: { maxDataBytes?: number } = {},
): Promise<ReadBackup> {
  const maxData = opts.maxDataBytes ?? MAX_DATA_BYTES;
  let manifest: BackupManifest | undefined;
  let data: BackupData | undefined;
  const photos: string[] = [];
  let index = 0;
  /** The first problem an entry had: the pipeline itself may report a later "premature close" instead. */
  let failure: Error | undefined;

  const extract = tar.extract();
  extract.on("entry", (header, stream, next) => {
    const at = index++;
    // A refused entry destroys the extractor with `failure` (reported by the catch below), and tar-stream passes that
    // error on to the open entry stream too: without a listener it would be an uncaught exception.
    stream.on("error", () => {});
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
        const body = JSON.parse((await readAll(stream, maxData, tooBigData)).toString()) as { tables?: unknown };
        if (!body.tables || typeof body.tables !== "object") throw notBackup();
        if (!Object.values(body.tables).every((rows) => Array.isArray(rows))) throw notBackup();
        // A photo row's file and thumb are joined to the photos folder later (serving, deleting, backing up).
        const photoRows = (body.tables as BackupData).photos ?? [];
        if (!photoRows.every((r) => isSafeRelPath(r.file) && isSafeRelPath(r.thumb))) throw notBackup();
        // Feedback rows name their own screenshot files (absent in an older backup): only feedback/<id>.png and
        // feedback/<id>.thumb.webp, since deleting the feedback removes them. undefined: a backup from before the
        // feedback columns existed has no such key.
        const feedbackRows = (body.tables as BackupData).feedback ?? [];
        const ownFiles = (r: Record<string, unknown>) =>
          isOwnFeedbackFile(r.image, r.id, ".png") && isOwnFeedbackFile(r.thumb, r.id, ".thumb.webp");
        if (!feedbackRows.every(ownFiles)) throw notBackup();
        // Gear: every product has a container (the shelf reads its open one), and a use's container is its product's.
        if (!gearConsistent(body.tables as BackupData)) throw notBackup();
        if (!externalValid(body.tables as BackupData))
          throw new HttpError(400, "invalid_input", RESTORE_MESSAGES.badRow("ext_devices"));
        if (!camerasValid(body.tables as BackupData))
          throw new HttpError(400, "invalid_input", RESTORE_MESSAGES.badRow("cameras"));
        if (!stillsValid(body.tables as BackupData))
          throw new HttpError(400, "invalid_input", RESTORE_MESSAGES.badRow("camera_stills"));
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
        failure ??= err instanceof SyntaxError ? notBackup() : (err as Error);
        extract.destroy(failure);
      },
    );
  });

  try {
    await pipeline(createReadStream(file), createGunzip(), extract);
  } catch (caught) {
    const err = failure ?? caught;
    if (err instanceof HttpError) throw err;
    const e = err as NodeJS.ErrnoException;
    // The file may be fine: the disk here isn't (full, read-only, permissions).
    if (e.syscall) throw new HttpError(507, "storage", RESTORE_MESSAGES.disk(e.code ?? e.message));
    if (e.code === "Z_BUF_ERROR" || /unexpected end/i.test(e.message ?? ""))
      throw new HttpError(400, "invalid_input", RESTORE_MESSAGES.damaged);
    throw notBackup();
  }
  if (!manifest || !data) throw notBackup();
  return { manifest, data, photos };
}

/** Only the manifest of a backup file (its first entry), for the confirm sheet. */
export async function readManifest(file: string): Promise<BackupManifest> {
  const source = createReadStream(file);
  const gunzip = createGunzip();
  const extract = tar.extract();
  const first = new Promise<BackupManifest>((resolve, reject) => {
    extract.once("entry", (header, stream) => {
      if (header.type !== "file" || header.name !== MANIFEST_ENTRY) return reject(notBackup());
      readAll(stream, MAX_MANIFEST).then((buf) => {
        try {
          const parsed = BackupManifestSchema.safeParse(JSON.parse(buf.toString()));
          if (parsed.success) resolve(parsed.data);
          else reject(notBackup());
        } catch {
          reject(notBackup());
        }
      }, reject);
    });
    extract.once("finish", () => reject(notBackup()));
  });
  const flow = pipeline(source, gunzip, extract);
  flow.catch(() => {});
  try {
    return await Promise.race([
      first,
      flow.then(
        () => Promise.reject(notBackup()),
        (err: NodeJS.ErrnoException) =>
          Promise.reject(
            err.code === "Z_BUF_ERROR" ? new HttpError(400, "invalid_input", RESTORE_MESSAGES.damaged) : notBackup(),
          ),
      ),
    ]);
  } finally {
    source.destroy();
  }
}

/** A Postgres array literal ({"a","b"}), so a pg array column gets one parameter. */
const pgArray = (v: unknown[]): string =>
  `{${v.map((x) => (x === null ? "NULL" : `"${String(x).replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`)).join(",")}}`;

/** Column name → data_type of a table as the database has it now (at whatever migration it is). */
async function liveColumns(tx: Executor, table: string): Promise<Map<string, string>> {
  const rows = (await tx.execute(
    sql`SELECT column_name, data_type FROM information_schema.columns WHERE table_schema = 'public' AND table_name = ${table}`,
  )) as unknown as { column_name: string; data_type: string }[];
  return new Map(rows.map((r) => [r.column_name, r.data_type]));
}

const encode = (type: string, v: unknown): unknown => {
  if (v === null || v === undefined) return null;
  if (type === "json" || type === "jsonb") return JSON.stringify(v);
  if (type === "ARRAY") return pgArray(v as unknown[]);
  return v;
};

/**
 * Inserts rows (database column names) into `table` naming only the columns the rows have, so it works against the
 * schema of the backup's migration. A column the table doesn't have refuses the backup. `conflict` upserts on `pk`.
 */
async function insertRows(
  tx: Executor,
  label: string,
  table: string,
  rows: Record<string, unknown>[],
  conflict?: { pk: string; mode: "update" | "nothing" },
) {
  if (!rows.length) return;
  const types = await liveColumns(tx, table);
  const names = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  for (const n of names)
    if (!types.has(n)) throw new HttpError(400, "invalid_input", RESTORE_MESSAGES.unknownColumn(label, n));
  const cols = sql.join(
    names.map((n) => sql.identifier(n)),
    sql`, `,
  );
  const onConflict = !conflict
    ? sql``
    : conflict.mode === "nothing"
      ? sql` ON CONFLICT (${sql.identifier(conflict.pk)}) DO NOTHING`
      : sql` ON CONFLICT (${sql.identifier(conflict.pk)}) DO UPDATE SET ${sql.join(
          names.filter((n) => n !== conflict.pk).map((n) => sql`${sql.identifier(n)} = excluded.${sql.identifier(n)}`),
          sql`, `,
        )}`;
  for (let i = 0; i < rows.length; i += BATCH) {
    const values = sql.join(
      rows.slice(i, i + BATCH).map(
        (r) =>
          sql`(${sql.join(
            names.map((n) => (n in r ? sql`${encode(types.get(n)!, r[n])}` : sql`DEFAULT`)),
            sql`, `,
          )})`,
      ),
      sql`, `,
    );
    await tx.execute(sql`INSERT INTO ${sql.identifier(table)} (${cols}) VALUES ${values}${onConflict}`);
  }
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

/**
 * An Activity row already here is kept, but an undo it doesn't know of is added: the data restored is as it was after
 * the undo. The other way round (undone here, not in the backup) the mark stays: it is part of this Rhizel's log.
 */
async function keepUndone(tx: Executor, rows: Record<string, unknown>[]): Promise<void> {
  for (const r of rows)
    if (r.undone_by)
      await tx.execute(
        sql`UPDATE activity SET undone_by = ${r.undone_by}::uuid WHERE id = ${r.id}::uuid AND undone_by IS NULL`,
      );
}

const tableName = (t: PgTable) => getTableName(t);
/** Tables restored over what this Rhizel already has (built-in species, its default settings): the backup wins. */
const PK: Record<string, string> = { species: "id", settings: "key" };

/** Inserts every backed-up table, in order. Returns rows per table. */
async function insertAll(tx: Executor, data: BackupData): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  for (const [name, src] of Object.entries(BACKUP_TABLES)) {
    let rows = data[name] ?? [];
    if (name === "plants") rows = parentsFirst(rows);
    // Only what a backup carries: a hand-edited file can't bring its own login password or other instance-only rows.
    if (name === "settings") rows = rows.filter((r) => BACKUP_SETTING_KEYS.includes(String(r.key)));
    // Nor a camera's login: the grower types it again.
    if (name === "cameras") rows = rows.map((r) => ({ ...r, username: null, secret: null, refused_at: null }));
    const pk = PK[name];
    // This Rhizel's add-only log, and its feedback (which doesn't count as data), may already hold some of the
    // backup's entries (same Rhizel, data deleted since): the one here is kept.
    const conflict = pk
      ? ({ pk, mode: "update" } as const)
      : name === "activity" || name === "feedback"
        ? ({ pk: "id", mode: "nothing" } as const)
        : undefined;
    try {
      await insertRows(tx, name, tableName(src.table), rows, conflict);
      if (name === "activity") await keepUndone(tx, rows);
    } catch (err) {
      if (err instanceof HttpError) throw err;
      // A constraint or type the row breaks (class 22 / 23): the backup's fault, not the server's.
      const code = String((err as { cause?: { code?: string } }).cause?.code ?? "");
      if (/^2[23]/.test(code)) throw new HttpError(400, "invalid_input", RESTORE_MESSAGES.badRow(name));
      throw err;
    }
    counts[name] = rows.length;
  }
  return counts;
}

/**
 * This Rhizel's own rows that a backup never carries (or, like feedback, which doesn't count as data, may not),
 * kept across a schema replay; re-added with the key named.
 */
const LOCAL_TABLES: [PgTable, string][] = [
  [s.setting, "key"],
  [s.species, "id"],
  [s.notifyTarget, "id"],
  [s.pushDevice, "id"],
  [s.accessKey, "id"],
  [s.notifyLog, "key"],
  [s.cameraStillLeftover, "file"],
  [s.activity, "id"],
  [s.feedback, "id"],
];

async function readLocal(tx: Executor) {
  const out: { table: string; pk: string; rows: Record<string, unknown>[] }[] = [];
  for (const [t, pk] of LOCAL_TABLES) {
    const table = tableName(t);
    const rows = (await tx.execute(sql`SELECT * FROM ${sql.identifier(table)}`)) as unknown as Record<
      string,
      unknown
    >[];
    out.push({ table, pk, rows: [...rows] });
  }
  return out;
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
  // Node logins live in the broker, not in a backup: on a new broker each node needs a new password.
  const nodes = await tx.select({ id: s.node.id }).from(s.node).where(ne(s.node.status, "removed")).limit(1);
  if (nodes.length) out.push("node_logins");
  return out;
}

/** Moves every file under `from` to the same place under `to`, but those `skip` names (relative to `from`). */
async function moveTree(from: string, to: string, skip: (rel: string) => boolean = () => false) {
  for (const rel of await readdir(from, { recursive: true, withFileTypes: true })) {
    if (!rel.isFile()) continue;
    const src = join(rel.parentPath, rel.name);
    const sub = src.slice(from.length + 1);
    if (skip(sub)) continue;
    const dest = join(to, sub);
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
    // Left by a restore the process didn't finish (killed, out of memory): it can hold every photo of a backup.
    for (const n of await readdir(config.photoDir).catch(() => [] as string[]))
      if (n.startsWith(".restore-")) await rm(join(config.photoDir, n), { recursive: true, force: true });
    if (!(await isEmpty(db))) throw new ConflictError(RESTORE_MESSAGES.notEmpty);
    const scratch = join(config.photoDir, `.restore-${randomUUID()}`);
    await mkdir(scratch, { recursive: true });
    try {
      const { manifest, data } = await readBackup(file, scratch);
      const current = await currentMigration(db);
      if (manifest.migration > current) throw new ConflictError(RESTORE_MESSAGES.newer(manifest.version));

      const { counts, missing, localFeedback } = await db.transaction(async (tx) => {
        if (!(await isEmpty(tx))) throw new ConflictError(RESTORE_MESSAGES.notEmpty);
        // Feedback already here wins over the backup's copy of the same id, its row and its files together.
        const localFeedback = new Set((await tx.select({ id: s.feedback.id }).from(s.feedback)).map((r) => r.id));
        let counts: Record<string, number>;
        // Lock order: device values, then readings, then devices, as the external writer takes them (a value, then
        // its reading's last value, then the device's status in its own transaction), so a write in flight finishes
        // first and none waits on the restore in the other order. Values left by a deleted device (not grower
        // data, so still here) give way to the backup's, which may share their keys.
        await tx.execute(sql`TRUNCATE ext_sample, ext_sample_5m, ext_sample_1h, ext_mapping, ext_device, ext_login`);
        // Rows a node made on its own here (it connected before the restore) give way to the backup's.
        await tx.execute(
          sql`TRUNCATE binding, entity, node_config, node_event, sample, sample_5m, sample_1h, node, alert CASCADE`,
        );
        if (manifest.migration === current) counts = await insertAll(tx, data);
        else {
          // An older backup goes in at its own schema; the real migrations then bring it (and any data fix-ups
          // they carry) to this build's. This Rhizel's own rows sit out the replay and come back after.
          const local = await readLocal(tx);
          await dropAppSchema(tx);
          await applyMigrations(tx, 0, manifest.migration);
          counts = await insertAll(tx, data);
          await applyMigrations(tx, manifest.migration + 1, current);
          // Feedback here replaces the backup's copy of the same id, as a same-migration restore keeps it.
          for (const l of local) {
            await insertRows(tx, l.table, l.table, l.rows, {
              pk: l.pk,
              mode: l.table === tableName(s.feedback) ? "update" : "nothing",
            });
            if (l.table === tableName(s.activity)) await keepUndone(tx, l.rows);
          }
        }
        // A backup from before seed life (or with built-ins edited back then) gets it from the built-in files.
        await fillMissingKeys(tx, config.speciesDir);
        // 5-minute averages aren't in a backup: made again from the raw values it has (the last 30 days).
        await rollUp(tx, clockNow(), { lookback: "31 days" });
        await rollUpExternal(tx, clockNow(), { lookback: "31 days" });
        const missing = await setUpAgain(tx);
        await record(tx, {
          action: "backup.restore",
          data: { file: basename(file), version: manifest.version, made: manifest.created_at, counts },
        });
        return { counts, missing, localFeedback };
      });
      await moveTree(scratch, config.photoDir, (rel) => localFeedback.has(feedbackFileId(rel) ?? ""));
      return { from: manifest, counts, missing_photos: manifest.missing_photos, set_up_again: missing };
    } finally {
      await rm(scratch, { recursive: true, force: true });
    }
  });
}
