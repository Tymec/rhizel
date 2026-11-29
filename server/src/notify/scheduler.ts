import type { FastifyBaseLogger } from "fastify";
import { createReleaseChecker } from "../about/releaseCheck.js";
import { createDailyBackup } from "../backup/daily.js";
import type { BackupLock } from "../backup/lock.js";
import type { Config } from "../config.js";
import type { Db } from "../db/client.js";
import { rollUp } from "../ingest/rollups.js";
import { reconcile } from "../nodes/reconcile.js";
import type { NodesRuntime } from "../nodes/runtime.js";
import { cleanupIdempotencyKeys } from "../offline/idempotency.js";
import { logSettled } from "../plants/recovery.js";
import { sweepNotifications } from "./alerts.js";
import { pingHeartbeat, readHeartbeat } from "./channels.js";
import { runDigest } from "./digest.js";

type Deps = {
  db: Db;
  config: Config;
  log: FastifyBaseLogger;
  lock: BackupLock;
  fetchImpl?: typeof fetch;
  /** The broker connection once it's up (M2); node values are rolled up either way. */
  nodes?: () => NodesRuntime | null;
  /** The sensor check (M5a): swept every tick. */
  rules?: () => { sweep(now: Date): Promise<void> } | null;
  rollUpImpl?: typeof rollUp;
  reconcileImpl?: typeof reconcile;
};

/** One scheduler tick at `now`: the heartbeat when `every_min` minutes have passed since its last ping, then the digest. */
export function makeTick(deps: Deps): (now: Date) => Promise<void> {
  let lastPing: number | null = null;
  let pinging = false;
  const checkRelease = createReleaseChecker(deps.fetchImpl);
  let checking = false;
  const dailyBackup = createDailyBackup(deps);
  let backingUp = false;
  let lastKeyCleanup: number | null = null;
  let lastRollUp: number | null = null;
  let lastReconcile: number | null = null;
  const roll = deps.rollUpImpl ?? rollUp;
  const check = deps.reconcileImpl ?? reconcile;
  return async (now) => {
    // A restore rewrites every table: nothing else runs until it's done (design: backup & restore).
    if (deps.lock.busy() === "restore") return;
    // The tick's own writes (digest, settled plants) count as in flight, so a restore waits for them.
    const done = deps.lock.enterWrite();
    try {
      const hb = await readHeartbeat(deps.db);
      if (
        hb.enabled &&
        hb.url &&
        !pinging &&
        (lastPing === null || now.getTime() - lastPing >= hb.every_min * 60_000 - 1_000)
      ) {
        lastPing = now.getTime();
        // In the background: retries can take minutes and must not hold up the digest.
        pinging = true;
        void pingHeartbeat(deps.db)
          .catch((err: Error) => deps.log.warn({ err }, "heartbeat ping failed"))
          .finally(() => (pinging = false));
      }
      if (!checking) {
        // In the background too: a slow GitHub must not hold up the digest. Quiet on failure (design: versioning).
        checking = true;
        void checkRelease(deps.db, deps.config, now)
          .then((r) => r !== "skipped" && deps.log.debug({ release_check: r }, "release check"))
          .catch((err: Error) => deps.log.debug({ err }, "release check failed"))
          .finally(() => (checking = false));
      }
      if (!backingUp) {
        // In the background: a backup with many photos takes a while and must not hold up the digest.
        backingUp = true;
        void dailyBackup(now)
          .then((r) => r !== "skipped" && deps.log.info({ backup: r }, "daily backup"))
          .catch((err: Error) => deps.log.error({ err }, "daily backup failed"))
          .finally(() => (backingUp = false));
      }
      if (lastKeyCleanup === null || now.getTime() - lastKeyCleanup >= 3_600_000) {
        lastKeyCleanup = now.getTime();
        await cleanupIdempotencyKeys(deps.db, now);
      }
      if (lastRollUp === null || now.getTime() - lastRollUp >= 5 * 60_000 - 1_000) {
        lastRollUp = now.getTime();
        await roll(deps.db, now).catch((err: Error) => deps.log.warn({ err }, "node value rollup failed"));
      }
      const rt = deps.nodes?.();
      if (rt && (lastReconcile === null || now.getTime() - lastReconcile >= 3_600_000 - 1_000)) {
        lastReconcile = now.getTime();
        await check(deps.db, rt)
          .then((r) => r.missing.length && deps.log.warn({ missing: r.missing }, "nodes without a broker login"))
          .catch((err: Error) => deps.log.warn({ err }, "node logins check failed"));
      }
      const rules = deps.rules?.();
      if (rules) await rules.sweep(now).catch((err: Error) => deps.log.warn({ err }, "sensor check sweep failed"));
      await sweepNotifications(deps.db, deps.config, now).catch((err: Error) =>
        deps.log.warn({ err }, "alert notifications failed"),
      );
      await logSettled(deps.db, now);
      const r = await runDigest(deps.db, deps.config, now);
      if (r === "sent" || r === "failed") deps.log.info({ digest: r }, "daily digest");
    } catch (err) {
      deps.log.error({ err }, "notify tick failed");
    } finally {
      done();
    }
  };
}

/**
 * Ticks every minute (the first one right away); a tick still running skips the next.
 * Returns stop, which resolves once a tick in flight has finished: a digest sent but not yet recorded would go out
 * again after a restart. Background heartbeat pings aren't waited for (their retries can take minutes).
 */
export function startScheduler(deps: Deps, everyMs = 60_000, clock = () => new Date()): () => Promise<void> {
  const tick = makeTick(deps);
  let current: Promise<void> | null = null;
  let stopped = false;
  const run = () => {
    if (current || stopped) return;
    current = tick(clock()).finally(() => (current = null));
  };
  run();
  const timer = setInterval(run, everyMs);
  return async () => {
    stopped = true;
    clearInterval(timer);
    await current;
  };
}
