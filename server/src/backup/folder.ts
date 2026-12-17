import { createWriteStream } from "node:fs";
import { access, constants, readdir, rename, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { BACKUP_FILE_RE, type BackupFile, backupFileName, type LastBackup } from "@rhizel/shared";
import { eq } from "drizzle-orm";
import { record } from "../activity/record.js";
import { clockNow } from "../clock.js";
import type { Config } from "../config.js";
import type { Db, Executor } from "../db/client.js";
import { setting } from "../db/schema.js";
import { getSettings } from "../settings/service.js";
import { writeBackup } from "./archive.js";
import type { BackupLock } from "./lock.js";

const LAST_BACKUP_KEY = "last_backup";
const STALE_UPLOAD_MS = 60 * 60_000;
/** Who asked: the grower (Back up now), the browser (Download a backup) or the daily run. */
export type BackupHow = "now" | "download" | "daily";

export async function readLastBackup(db: Executor): Promise<LastBackup | null> {
  const [row] = await db.select().from(setting).where(eq(setting.key, LAST_BACKUP_KEY));
  return (row?.value as LastBackup | undefined) ?? null;
}

async function saveLastBackup(db: Executor, value: LastBackup) {
  await db
    .insert(setting)
    .values({ key: LAST_BACKUP_KEY, value })
    .onConflictDoUpdate({ target: setting.key, set: { value } });
}

/** The folder's own backups, newest first; none when the folder is missing. */
export async function listBackups(config: Config): Promise<BackupFile[]> {
  const names = await readdir(config.backupDir).catch(() => [] as string[]);
  const out: BackupFile[] = [];
  for (const name of names.filter((n) => BACKUP_FILE_RE.test(n))) {
    const st = await stat(join(config.backupDir, name)).catch(() => null);
    if (st?.isFile()) out.push({ name, bytes: st.size, created_at: st.mtime.toISOString() });
  }
  // The name sorts by time (rhizel-YYYYMMDD-HHMM).
  return out.sort((a, b) => b.name.localeCompare(a.name));
}

/** The folder must exist and be writable; the app never creates it (design: backup & restore). */
async function checkFolder(dir: string): Promise<string | null> {
  const st = await stat(dir).catch(() => null);
  if (!st?.isDirectory()) return `The backup folder ${dir} doesn't exist. Mount a volume there.`;
  try {
    await access(dir, constants.W_OK);
  } catch {
    return `The backup folder ${dir} isn't writable. Give the app's user (1000) write access.`;
  }
  return null;
}

const plain = (err: unknown) =>
  (err as NodeJS.ErrnoException)?.code === "ENOSPC"
    ? "The disk with the backup folder is full."
    : `The backup couldn't be written: ${(err as Error)?.message ?? String(err)}`;

/**
 * Writes a backup into BACKUP_DIR (a temp name, renamed when complete), keeps the newest `backup_keep` and stores
 * the result as `last_backup`. An I/O failure is the result, not a throw; a backup or restore already running is a
 * 409 (ConflictError). Needs an actor in context: the request's, or the daily run's.
 */
export async function backupToFolder(
  db: Db,
  config: Config,
  lock: BackupLock,
  how: BackupHow,
  now = clockNow(),
): Promise<LastBackup> {
  return lock.run("backup", async () => {
    const dir = config.backupDir;
    const at = now.toISOString();
    const problem = await checkFolder(dir);
    if (problem) {
      const r: LastBackup = { at, ok: false, error: problem };
      await saveLastBackup(db, r);
      return r;
    }
    const prefs = await getSettings(db, config);
    // Left by a crash or a restart mid-backup: nothing else writes these while the lock is held.
    for (const n of await readdir(dir)) if (/^\.rhizel-.*\.tmp$/.test(n)) await rm(join(dir, n), { force: true });
    // Restore uploads wait 15 min for their confirm; one left by a restart is gone after an hour.
    for (const n of await readdir(dir)) {
      if (!/^\.upload-.*\.tar\.gz$/.test(n)) continue;
      const st = await stat(join(dir, n)).catch(() => null);
      if (st && Date.now() - st.mtime.getTime() > STALE_UPLOAD_MS) await rm(join(dir, n), { force: true });
    }

    const name = backupFileName(now, prefs.timezone);
    const tmp = join(dir, `.${name}.tmp`);
    let r: LastBackup;
    try {
      const manifest = await writeBackup(db, config, createWriteStream(tmp), now);
      await rename(tmp, join(dir, name));
      const bytes = (await stat(join(dir, name))).size;
      r = { at, ok: true, file: name, bytes };
      for (const old of (await listBackups(config)).slice(prefs.backup_keep))
        await rm(join(dir, old.name), { force: true });
      await record(db, { action: "backup.create", data: { how, file: name, bytes, counts: manifest.counts } });
    } catch (err) {
      await rm(tmp, { force: true });
      r = { at, ok: false, error: plain(err) };
    }
    await saveLastBackup(db, r);
    return r;
  });
}
