import { and, eq, isNull } from "drizzle-orm";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import type { BackupLock } from "../backup/lock.js";
import type { Clock } from "../clock.js";
import type { Executor } from "../db/client.js";
import { node } from "../db/schema.js";
import { ConflictError, HttpError } from "../errors.js";
import type { TickOptions } from "../notify/scheduler.js";

/** Runs the scheduler's tick at a given time (createScheduler's runAt). */
export type Ticker = (now: Date, opts?: TickOptions) => Promise<void>;

/** Checks run before the clock moves; throws (a 409) when it must not move now. */
export type ClockGuard = () => Promise<void>;

/** The most steps one advance may take. */
export const MAX_ADVANCE_STEPS = 100_000;
/** The longest span one advance may cover. */
export const MAX_ADVANCE_DAYS = 400;

/**
 * The development clock (RHIZEL_DEV_CLOCK=1): a time set by hand that then runs on at real speed (the set time
 * plus the real time since). An advance moves it forward step by step and runs the scheduler's tick at each step,
 * so digests, reminders, alerts and backups happen in order, as they would have in real time. A set jumps without
 * running anything for the skipped span, like a server that was off.
 *
 * Forward only: it never reads earlier than real time or than a time it already returned, so every "since" spacing
 * and every escalation can only come sooner, never later.
 */
export class DevClock implements Clock {
  private base: number;
  private setAt: number;
  private ticker: Ticker | null = null;
  private guard: ClockGuard | null = null;
  private busy = false;
  private last = 0;

  constructor(private readonly realMs: () => number = Date.now) {
    this.base = realMs();
    this.setAt = this.base;
  }

  now(): Date {
    // Never back: not before real time, and not before a time already returned (a host clock stepped back).
    this.last = Math.max(this.last, this.base + (this.realMs() - this.setAt), this.realMs());
    return new Date(this.last);
  }

  get advancing(): boolean {
    return this.busy;
  }

  /** The scheduler to tick while advancing (main.ts); without one an advance only moves the time. */
  attach(ticker: Ticker): void {
    this.ticker = ticker;
  }

  /** What must hold before the clock moves (app.ts: no restore running, no real node). */
  guardWith(guard: ClockGuard): void {
    this.guard = guard;
  }

  /** Jumps forward to `at` without running anything for the skipped span. */
  async set(at: Date): Promise<void> {
    if (this.busy) throw new ConflictError("The clock is being advanced. Try again when it's done.");
    this.notBack(at);
    await this.guard?.();
    if (this.busy) throw new ConflictError("The clock is being advanced. Try again when it's done.");
    this.jump(at); // jump() never moves it back, even if real time passed `at` during the check
  }

  /** Moves forward to `to` in steps of `stepMinutes`, running the scheduler's tick at each step. Returns the steps. */
  async advance(to: Date, stepMinutes = 60): Promise<number> {
    if (this.busy) throw new ConflictError("The clock is already being advanced.");
    this.busy = true;
    try {
      const end = to.getTime();
      this.notBack(to);
      const now = this.now().getTime();
      if (end - now > MAX_ADVANCE_DAYS * 86_400_000)
        throw new HttpError(400, "invalid_input", `At most ${MAX_ADVANCE_DAYS} days in one advance.`);
      const stepMs = stepMinutes * 60_000;
      const plan = Math.ceil((end - now) / stepMs);
      if (plan > MAX_ADVANCE_STEPS)
        throw new HttpError(
          400,
          "invalid_input",
          `That is ${plan} steps; at most ${MAX_ADVANCE_STEPS} in one advance.`,
        );
      await this.guard?.();
      const start = this.now().getTime();
      const steps = Math.max(0, Math.ceil((end - start) / stepMs));
      for (let i = 1; i <= steps; i++) {
        const t = new Date(Math.min(start + i * stepMs, end));
        this.jump(t);
        await this.ticker?.(t, { catchUp: true });
      }
      if (steps === 0) this.jump(to);
      return steps;
    } finally {
      this.busy = false;
    }
  }

  private notBack(at: Date): void {
    const now = this.now();
    if (at.getTime() < now.getTime())
      throw new ConflictError(`The clock can't go back: it is already ${now.toISOString()}.`);
  }

  /** Moves the base to `at`; now() still never reads earlier than a time it already returned. */
  private jump(at: Date): void {
    this.base = at.getTime();
    this.setAt = this.realMs();
  }
}

/**
 * The clock doesn't move while a restore runs, or while any real (not simulated) node is on the system: virtual time
 * stays away from hardware.
 */
export function devClockGuard(db: Executor, lock: BackupLock): ClockGuard {
  return async () => {
    if (lock.busy() === "restore") throw new ConflictError("A restore is running. Try again when it's done.");
    const [real] = await db
      .select({ id: node.id })
      .from(node)
      .where(and(eq(node.simulated, false), isNull(node.removedAt)))
      .limit(1);
    if (real) throw new ConflictError("The clock can't move while a real node is on the system.");
  };
}

const iso = z.iso.datetime({ offset: true });

/**
 * The development clock's routes, registered only with RHIZEL_DEV_CLOCK=1 (otherwise they don't exist, a 404).
 * A session or an assistant key with the `dev` scope, like the rest of /api/dev/ (auth/guard.ts).
 */
export function devClockRoutes(clock: DevClock): FastifyPluginAsyncZod {
  return async (app) => {
    const view = () => ({ now: clock.now().toISOString(), advancing: clock.advancing });
    app.get("/api/dev/clock", async () => view());
    app.post("/api/dev/clock/set", { schema: { body: z.object({ now: iso }) } }, async (req) => {
      await clock.set(new Date(req.body.now));
      return view();
    });
    app.post(
      "/api/dev/clock/advance",
      { schema: { body: z.object({ to: iso, stepMinutes: z.number().int().min(1).optional() }) } },
      async (req) => {
        const steps = await clock.advance(new Date(req.body.to), req.body.stepMinutes ?? 60);
        return { now: clock.now().toISOString(), steps };
      },
    );
  };
}
