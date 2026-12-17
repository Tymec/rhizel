import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import type { Clock } from "../clock.js";
import { ConflictError, HttpError } from "../errors.js";
import type { TickOptions } from "../notify/scheduler.js";

/** Runs the scheduler's tick at a given time (createScheduler's runAt). */
export type Ticker = (now: Date, opts?: TickOptions) => Promise<void>;

/** The most steps one advance may take. */
export const MAX_ADVANCE_STEPS = 100_000;

/**
 * The development clock (RHIZEL_DEV_CLOCK=1): a time set by hand that then runs on at real speed (the set time
 * plus the real time since). An advance moves it forward step by step and runs the scheduler's tick at each step,
 * so digests, reminders, alerts and backups happen in order, as they would have in real time.
 */
export class DevClock implements Clock {
  private base: number;
  private setAt: number;
  private ticker: Ticker | null = null;
  private busy = false;

  constructor(private readonly realMs: () => number = Date.now) {
    this.base = realMs();
    this.setAt = this.base;
  }

  now(): Date {
    return new Date(this.base + (this.realMs() - this.setAt));
  }

  get advancing(): boolean {
    return this.busy;
  }

  /** The scheduler to tick while advancing (main.ts); without one an advance only moves the time. */
  attach(ticker: Ticker): void {
    this.ticker = ticker;
  }

  /** Sets the time, forward or back, without running anything. */
  set(at: Date): void {
    if (this.busy) throw new ConflictError("The clock is being advanced. Try again when it's done.");
    this.jump(at);
  }

  /** Moves forward to `to` in steps of `stepMinutes`, running the scheduler's tick at each step. Returns the steps. */
  async advance(to: Date, stepMinutes = 60): Promise<number> {
    if (this.busy) throw new ConflictError("The clock is already being advanced.");
    const start = this.now().getTime();
    const end = to.getTime();
    if (end < start)
      throw new ConflictError(`The clock can't go back: it is already ${new Date(start).toISOString()}.`);
    const stepMs = stepMinutes * 60_000;
    const steps = Math.ceil((end - start) / stepMs);
    if (steps > MAX_ADVANCE_STEPS)
      throw new HttpError(400, "invalid_input", `That is ${steps} steps; at most ${MAX_ADVANCE_STEPS} in one advance.`);
    this.busy = true;
    try {
      for (let i = 1; i <= steps; i++) {
        const t = new Date(Math.min(start + i * stepMs, end));
        this.jump(t);
        await this.ticker?.(t, { wait: true });
      }
      if (steps === 0) this.jump(to);
      return steps;
    } finally {
      this.busy = false;
    }
  }

  private jump(at: Date): void {
    this.base = at.getTime();
    this.setAt = this.realMs();
  }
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
      clock.set(new Date(req.body.now));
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
