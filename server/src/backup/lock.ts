import { ConflictError } from "../errors.js";

export type BackupJob = "backup" | "restore";
export type BackupLock = {
  /** What runs now, if anything. */
  busy(): BackupJob | null;
  /** Takes the lock now, before any await (no window for a second job); returns release. Throws 409 when held. */
  take(job: BackupJob): () => void;
  /**
   * Runs fn as the only backup or restore; throws 409 when one already runs. A restore first waits for writes in
   * flight, a backup for `enterDelete`'s.
   */
  run<T>(job: BackupJob, fn: () => Promise<T>): Promise<T>;
  /** A write (request or scheduler tick) starts; call the returned function when it's done. */
  enterWrite(): () => void;
  /**
   * `enterWrite` for deleting files a backup may read: null while a backup or restore runs, and one that starts
   * meanwhile waits for it.
   */
  enterDelete(): (() => void) | null;
  /** After `take`: resolves once no `enterDelete` is in flight. */
  deletesDone(): Promise<void>;
};

export const BUSY_MESSAGE: Record<BackupJob, string> = {
  backup: "A backup is being made. Try again in a minute.",
  restore: "Restoring a backup, try again in a minute",
};

/** How long a restore or backup waits for writes already running before it goes ahead anyway. */
const DRAIN_MS = 30_000;

/** One backup or restore at a time, in this process (design: backup & restore). */
export function createBackupLock(): BackupLock {
  let current: BackupJob | null = null;
  let writes = 0;
  let drained: (() => void) | null = null;
  let deletes = 0;
  let deleted: (() => void) | null = null;

  const take = (job: BackupJob) => {
    if (current) throw new ConflictError(BUSY_MESSAGE[current]);
    current = job;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      current = null;
    };
  };

  /** Resolves once no write is in flight (or after DRAIN_MS). */
  const drain = () =>
    writes === 0
      ? Promise.resolve()
      : new Promise<void>((resolve) => {
          const t = setTimeout(resolve, DRAIN_MS);
          drained = () => {
            clearTimeout(t);
            resolve();
          };
        });

  const deletesDone = () =>
    deletes === 0
      ? Promise.resolve()
      : new Promise<void>((resolve) => {
          const t = setTimeout(resolve, DRAIN_MS);
          deleted = () => {
            clearTimeout(t);
            resolve();
          };
        });

  const enterWrite = () => {
    writes++;
    let done = false;
    return () => {
      if (done) return;
      done = true;
      writes--;
      if (writes === 0 && drained) {
        const d = drained;
        drained = null;
        d();
      }
    };
  };

  return {
    busy: () => current,
    take,
    deletesDone,
    enterWrite,
    enterDelete() {
      if (current) return null;
      const written = enterWrite();
      deletes++;
      let done = false;
      return () => {
        if (done) return;
        done = true;
        written();
        deletes--;
        if (deletes === 0 && deleted) {
          const d = deleted;
          deleted = null;
          d();
        }
      };
    },
    async run(job, fn) {
      const release = take(job);
      try {
        // Writes that started before the restore finish first; new ones are refused while it's busy.
        await (job === "restore" ? drain() : deletesDone());
        return await fn();
      } finally {
        release();
      }
    },
  };
}
