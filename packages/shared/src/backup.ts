import { z } from "zod";
import { HEAT_SINCE_KEY } from "./heat.js";
import { SettingsSchema } from "./settings.js";
import { nowIn } from "./time.js";

/** A backup the app made: `rhizel-YYYYMMDD-HHMM.tar.gz` (design: backup & restore). */
export const BACKUP_FILE_RE = /^rhizel-\d{8}-\d{4}\.tar\.gz$/;

/** The file name for a backup made at `at`, in the Settings timezone. */
export function backupFileName(at: Date, timeZone: string): string {
  const local = nowIn(timeZone, at); // YYYY-MM-DDTHH:mm
  return `rhizel-${local.slice(0, 10).replaceAll("-", "")}-${local.slice(11, 16).replace(":", "")}.tar.gz`;
}

/**
 * Settings a backup carries: the grower's preferences, and since when heat is recorded (without it restored batches
 * would be read against the wrong day). Instance state and secrets stay out.
 */
export const BACKUP_SETTING_KEYS: string[] = [...Object.keys(SettingsSchema.shape), "welcome_done", HEAT_SINCE_KEY];

/** `rhizel-backup.json`, the first entry of every backup. */
export const BackupManifestSchema = z.object({
  app: z.literal("rhizel"),
  format: z.literal(1),
  /** Build version; "dev" on dev builds. Shown only: `migration` decides whether it can be restored. */
  version: z.string(),
  commit: z.string().nullable(),
  /** Index of the newest applied migration (drizzle/meta/_journal.json). */
  migration: z.number().int().min(0),
  created_at: z.string(),
  /** Rows per table, plus `photo_files`. */
  counts: z.record(z.string(), z.number().int().min(0)),
  /** Files a photo row pointed at that weren't on disk when the backup was made. */
  missing_photos: z.array(z.string()),
});
export type BackupManifest = z.infer<typeof BackupManifestSchema>;

export type LastBackup = { at: string; ok: boolean; file?: string; bytes?: number; error?: string };

export type BackupFile = { name: string; bytes: number; created_at: string };

export type BackupStatus = {
  /** BACKUP_DIR, shown read-only. */
  dir: string;
  time: string | null;
  keep: number;
  last: LastBackup | null;
  running: boolean;
  /** Newest first. */
  files: BackupFile[];
  /** No grower data yet: a restore is possible. */
  empty: boolean;
};

export const SET_UP_AGAIN = ["channels", "push", "heartbeat", "keys", "node_logins"] as const;
export type SetUpAgain = (typeof SET_UP_AGAIN)[number];

export type RestoreReport = {
  from: BackupManifest;
  counts: Record<string, number>;
  missing_photos: string[];
  set_up_again: SetUpAgain[];
};
