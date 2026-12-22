import { inQuietHours, isAway, type LastBackup, localClock, type Message, type Settings } from "@rhizel/shared";
import type { Actor } from "../activity/context.js";
import { withActor } from "../activity/context.js";
import type { Config } from "../config.js";
import type { Db } from "../db/client.js";
import { dispatch } from "../notify/dispatch.js";
import { getSettings } from "../settings/service.js";
import { backupToFolder, readLastBackup } from "./folder.js";
import type { BackupLock } from "./lock.js";

const DAILY_BACKUP: Actor = { type: "system", id: null, label: "Daily backup" };

/**
 * Time for the daily backup: on or after `backup_time` (local), and the last try, if today, was before that time.
 * A backup made by hand earlier in the day doesn't count; a failed try after the time isn't repeated until tomorrow.
 */
export function dailyBackupDue(s: Settings, last: LastBackup | null, now: Date): boolean {
  if (!s.backup_time) return false;
  const { date, time } = localClock(now, s.timezone);
  if (time < s.backup_time) return false;
  if (!last) return true;
  const prev = localClock(new Date(last.at), s.timezone);
  return prev.date !== date || prev.time < s.backup_time;
}

export type DailyDeps = {
  db: Db;
  config: Config;
  lock: BackupLock;
  /** Sends the failure notice; dispatch to every channel by default. */
  notify?: (m: Message) => Promise<unknown>;
};

/**
 * The scheduler's daily backup, called every tick. A failure sends one "Backup failed" notice (Warnings),
 * held back during quiet hours and while the grower is away, and sent on the first tick after them unless a newer
 * backup worked. Skips while a backup or restore runs.
 */
export function createDailyBackup(deps: DailyDeps): (now: Date) => Promise<"skipped" | "ok" | "failed"> {
  const notify = deps.notify ?? ((m: Message) => dispatch(deps.db, deps.config, m));
  let pending: Message | null = null;

  const flush = async (s: Settings, now: Date) => {
    if (!pending) return;
    const { date, time } = localClock(now, s.timezone);
    if (inQuietHours(time, s.quiet_hours) || isAway(s.away, date)) return;
    const m = pending;
    pending = null;
    if ((await readLastBackup(deps.db))?.ok) return;
    await notify(m);
  };

  return async (now) => {
    const s = await getSettings(deps.db, deps.config);
    await flush(s, now);
    if (deps.lock.busy() || !dailyBackupDue(s, await readLastBackup(deps.db), now)) return "skipped";
    const r = await withActor(DAILY_BACKUP, () => backupToFolder(deps.db, deps.config, deps.lock, "daily", now));
    if (r.ok) return "ok";
    pending = {
      title: "Backup failed",
      body: r.error ?? "The backup couldn't be made.",
      url: "/settings/data",
      level: "warning",
      tag: "backup",
      topic: "warnings",
    };
    await flush(s, now);
    return "failed";
  };
}
