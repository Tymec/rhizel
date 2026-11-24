import { ConflictError } from "../errors.js";

export type BackupJob = "backup" | "restore";
export type BackupLock = {
  /** What runs now, if anything. */
  busy(): BackupJob | null;
  /** Runs fn as the only backup or restore; throws 409 when one already runs. */
  run<T>(job: BackupJob, fn: () => Promise<T>): Promise<T>;
};

export const BUSY_MESSAGE: Record<BackupJob, string> = {
  backup: "A backup is being made. Try again in a minute.",
  restore: "Restoring a backup, try again in a minute",
};

/** One backup or restore at a time, in this process (design: backup & restore). */
export function createBackupLock(): BackupLock {
  let current: BackupJob | null = null;
  return {
    busy: () => current,
    async run(job, fn) {
      if (current) throw new ConflictError(BUSY_MESSAGE[current]);
      current = job;
      try {
        return await fn();
      } finally {
        current = null;
      }
    },
  };
}
