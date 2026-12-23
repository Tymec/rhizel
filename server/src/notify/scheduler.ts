import type { FastifyBaseLogger } from "fastify";
import { createReleaseChecker } from "../about/releaseCheck.js";
import { createDailyBackup } from "../backup/daily.js";
import type { BackupLock } from "../backup/lock.js";
import { clockNow } from "../clock.js";
import type { Config } from "../config.js";
import type { Db } from "../db/client.js";
import { rollUpExternal } from "../external/rollups.js";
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
  /** Cameras' hourly timelapse pictures. */
  timelapse?: () => { tick(now: Date): Promise<void> } | null;
  rollUpImpl?: typeof rollUp;
  rollUpExternalImpl?: typeof rollUpExternal;
  reconcileImpl?: typeof reconcile;
};

/**
 * Tick options. `catchUp` (the development clock's advance, dev/clock.ts): waits for the daily backup and the
 * timelapse pictures it starts, and skips the heartbeat ping and the release check, which report on the real host and real releases.
 */
export type TickOptions = { catchUp?: boolean };

/** One scheduler tick at `now`: the heartbeat when `every_min` minutes have passed since its last ping, then the digest. */
export function makeTick(deps: Deps): (now: Date, opts?: TickOptions) => Promise<void> {
  let lastPing: number | null = null;
  let pinging = false;
  const checkRelease = createReleaseChecker(deps.fetchImpl);
  let checking = false;
  const dailyBackup = createDailyBackup(deps);
  let backingUp = false;
  let picturing = false;
  let lastKeyCleanup: number | null = null;
  let lastRollUp: number | null = null;
  let lastReconcile: number | null = null;
  const roll = deps.rollUpImpl ?? rollUp;
  const rollExternal = deps.rollUpExternalImpl ?? rollUpExternal;
  const check = deps.reconcileImpl ?? reconcile;
  /** Milliseconds since `last`; never run, or a clock set back (dev/clock.ts), counts as long ago. */
  const since = (now: Date, last: number | null) =>
    last === null || now.getTime() < last ? Number.POSITIVE_INFINITY : now.getTime() - last;
  return async (now, opts = {}) => {
    // A restore rewrites every table: nothing else runs until it's done (design: backup & restore).
    if (deps.lock.busy() === "restore") return;
    // The tick's own writes (digest, settled plants) count as in flight, so a restore waits for them.
    const done = deps.lock.enterWrite();
    let backup: Promise<unknown> | undefined;
    let pictures: Promise<unknown> | undefined;
    try {
      const hb = await readHeartbeat(deps.db);
      if (!opts.catchUp && hb.enabled && hb.url && !pinging && since(now, lastPing) >= hb.every_min * 60_000 - 1_000) {
        lastPing = now.getTime();
        // In the background: retries can take minutes and must not hold up the digest.
        pinging = true;
        void pingHeartbeat(deps.db)
          .catch((err: Error) => deps.log.warn({ err }, "heartbeat ping failed"))
          .finally(() => (pinging = false));
      }
      if (!opts.catchUp && !checking) {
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
        backup = dailyBackup(now)
          .then((r) => r !== "skipped" && deps.log.info({ backup: r }, "daily backup"))
          .catch((err: Error) => deps.log.error({ err }, "daily backup failed"))
          .finally(() => (backingUp = false));
      }
      const timelapse = deps.timelapse?.();
      if (timelapse && !picturing) {
        // In the background: a camera that doesn't answer takes its time and must not hold up the digest.
        picturing = true;
        pictures = timelapse
          .tick(now)
          .catch((err: Error) => deps.log.warn({ err }, "timelapse pictures failed"))
          .finally(() => (picturing = false));
      }
      if (since(now, lastKeyCleanup) >= 3_600_000) {
        lastKeyCleanup = now.getTime();
        await cleanupIdempotencyKeys(deps.db, now);
      }
      if (since(now, lastRollUp) >= 5 * 60_000 - 1_000) {
        lastRollUp = now.getTime();
        await roll(deps.db, now).catch((err: Error) => deps.log.warn({ err }, "node value rollup failed"));
        // Apart from the node rollup: one failing never holds up the other.
        await rollExternal(deps.db, now).catch((err: Error) => deps.log.warn({ err }, "external value rollup failed"));
      }
      const rt = deps.nodes?.();
      if (rt && since(now, lastReconcile) >= 3_600_000 - 1_000) {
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
      if (opts.catchUp) await Promise.all([backup, pictures]);
    } catch (err) {
      deps.log.error({ err }, "notify tick failed");
    } finally {
      done();
    }
  };
}

export type Scheduler = {
  /** Resolves once a tick in flight has finished. */
  stop(): Promise<void>;
  /** One tick at `now`, after the one in flight; the timer's ticks skip while it runs (dev/clock.ts advance). */
  runAt(now: Date, opts?: TickOptions): Promise<void>;
};

/**
 * Ticks every minute (the first one right away) at the app's clock; a tick still running skips the next.
 * Its stop resolves once a tick in flight has finished: a digest sent but not yet recorded would go out
 * again after a restart. Background heartbeat pings aren't waited for (their retries can take minutes).
 */
export function createScheduler(deps: Deps, everyMs = 60_000, clock = clockNow): Scheduler {
  const tick = makeTick(deps);
  let current: Promise<void> | null = null;
  let stopped = false;
  const run = () => {
    if (current || stopped) return;
    current = tick(clock()).finally(() => (current = null));
  };
  run();
  const timer = setInterval(run, everyMs);
  return {
    async stop() {
      stopped = true;
      clearInterval(timer);
      await current;
    },
    async runAt(now, opts) {
      while (current) await current.catch(() => {});
      if (stopped) return;
      const mine = tick(now, opts).finally(() => (current = null));
      current = mine;
      await mine;
    },
  };
}

/** createScheduler, returning only its stop. */
export function startScheduler(deps: Deps, everyMs = 60_000, clock = clockNow): () => Promise<void> {
  return createScheduler(deps, everyMs, clock).stop;
}
