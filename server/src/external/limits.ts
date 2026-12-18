import { classify, type ExtMetric, type Level, type Limits } from "@rhizel/shared";
import { and, eq, isNull } from "drizzle-orm";
import { SENSOR_CHECK, withActor } from "../activity/context.js";
import { clockNow } from "../clock.js";
import type { Db } from "../db/client.js";
import { alert, extDevice, extMapping } from "../db/schema.js";
import type { BusEvent, EventBus } from "../events/bus.js";
import { type AlertChange, type AlertRow, alertView, syncAlert } from "../rules/alerts.js";
import { Clocks } from "../rules/clock.js";
import { mappingFresh } from "./status.js";

const MIN = 60_000;
/** As the rules engine's (M5a): out for 10 minutes, humidity 30 (it swings with every watering and door). */
export const EXT_OUT_FOR_MS: Partial<Record<ExtMetric, number>> = {
  air_c: 10 * MIN,
  rh: 30 * MIN,
  probe_c: 10 * MIN,
  watts: 10 * MIN,
};

type Value = Extract<BusEvent, { type: "ext_value" }>;
type Reading = typeof extMapping.$inferSelect & { device: typeof extDevice.$inferSelect };

const keyOf = (mappingId: string, metric: string) => ({
  scopeType: "external" as const,
  scopeId: mappingId,
  kind: "out_of_range" as const,
  metric,
});
const limitsOf = (m: Reading): Limits => ({
  ...(m.alertMin !== null && { min: m.alertMin }),
  ...(m.alertMax !== null && { max: m.alertMax }),
});
/** Checked: the reading exists, is placed, its device is on and it has a limit. */
const checked = (m: Reading | null, metric: string | null): m is Reading =>
  !!m?.device.enabled && !!m.targetType && (m.alertMin !== null || m.alertMax !== null) && m.metric === metric;

export type ExtLimitsDeps = {
  db: Db;
  bus: EventBus;
  log: { warn(obj: object, msg: string): void };
  notify: (a: AlertRow, change: AlertChange) => Promise<void>;
};

/**
 * "Tell me when it's outside" for external readings (MQ): the M5a rules (out for 10 minutes, 30 for humidity; back
 * by the 5 % margin) with the shared clocks and `syncAlert`, scope `external`, warnings only. Its own listener, not
 * the rules engine: that one also evaluates safety and must never take external input (06 WS-DET-10).
 */
export class ExtLimits {
  private readonly clocks = new Clocks();
  private chain: Promise<void> = Promise.resolve();
  private off: (() => void) | null = null;
  private timer: NodeJS.Timeout | null = null;

  constructor(private readonly deps: ExtLimitsDeps) {}

  /** Listens to values and device changes (buildApp). */
  listen(): void {
    if (this.off) return;
    this.off = this.deps.bus.on((e) => {
      if (e.type === "ext_value") void this.queue(() => this.onValue(e));
      if (e.type === "external_device") void this.queue(() => this.sweep(clockNow()));
    });
  }

  /** Looks at quiet readings' warnings again every `ms` (main.ts; tests call `sweep`). */
  startSweeps(ms = 60_000): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.queue(() => this.sweep(clockNow())), ms);
    this.timer.unref?.();
  }

  stop(): void {
    this.off?.();
    this.off = null;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** Resolves once everything given so far has been handled (tests, shutdown). */
  async settled(): Promise<void> {
    let last: Promise<void>;
    do {
      last = this.chain;
      await last;
    } while (last !== this.chain);
  }

  private queue(fn: () => Promise<void>): Promise<void> {
    this.chain = this.chain
      .then(fn)
      .catch((err) => this.deps.log.warn({ err: String(err) }, "external limit check failed"));
    return this.chain;
  }

  private async reading(id: string): Promise<Reading | null> {
    const [r] = await this.deps.db
      .select()
      .from(extMapping)
      .innerJoin(extDevice, eq(extDevice.id, extMapping.deviceId))
      .where(eq(extMapping.id, id));
    return r ? { ...r.ext_mapping, device: r.ext_device } : null;
  }

  private async openAlert(mappingId: string, metric: string): Promise<AlertRow | undefined> {
    const k = keyOf(mappingId, metric);
    const [a] = await this.deps.db
      .select()
      .from(alert)
      .where(
        and(
          eq(alert.scopeType, k.scopeType),
          eq(alert.scopeId, k.scopeId),
          eq(alert.kind, k.kind),
          eq(alert.metric, metric),
          isNull(alert.closedAt),
        ),
      );
    return a;
  }

  /** A stored value: feeds its clock, then opens or closes the reading's warning. */
  onValue(e: Value): Promise<void> {
    return withActor(SENSOR_CHECK, () => this.checkValue(e));
  }

  private async checkValue(e: Value): Promise<void> {
    const m = await this.reading(e.mappingId);
    const ck = `external:${e.mappingId}:${e.metric}`;
    if (!checked(m, e.metric)) {
      this.clocks.forget(ck);
      await this.apply(e.mappingId, e.metric, null, clockNow(), { value: e.value, why: "no_limits" });
      return;
    }
    const open = await this.openAlert(e.mappingId, e.metric);
    const current: Level = open ? "warn" : "ok";
    // Warnings only: an external value is never urgent (and never a safety input).
    const raw: Level = classify(e.value, limitsOf(m), current) === "ok" ? "ok" : "warn";
    this.clocks.feed(ck, raw, e.at);
    await this.decide(m, ck, e.value, e.at);
  }

  private async decide(m: Reading, ck: string, value: number, at: Date): Promise<void> {
    const last = this.clocks.last(ck);
    if (!last) return;
    if (last.raw === "ok") {
      await this.apply(m.id, m.metric, null, at, { value });
      return;
    }
    const outFor = EXT_OUT_FOR_MS[m.metric as ExtMetric] ?? 10 * MIN;
    if (this.clocks.confirmed(ck, at, outFor) !== "warn") return;
    const below = m.alertMin !== null && value < m.alertMin;
    await this.apply(
      m.id,
      m.metric,
      { severity: "warning", value, limit: below ? m.alertMin : m.alertMax, test: false },
      at,
      { value, out_since: last.since.toISOString() },
    );
  }

  private async apply(
    mappingId: string,
    metric: string,
    want: Parameters<typeof syncAlert>[2],
    now: Date,
    reason: Record<string, unknown>,
  ): Promise<void> {
    const r = await this.deps.db.transaction((tx) => syncAlert(tx, keyOf(mappingId, metric), want, now, reason));
    if (r) await this.changed(r.alert, r.change);
  }

  private async changed(a: AlertRow, change: AlertChange): Promise<void> {
    try {
      await this.deps.notify(a, change);
    } catch (err) {
      this.deps.log.warn({ err: String(err), alert: a.id }, "alert notification failed");
    }
    const view = await alertView(this.deps.db, a);
    this.deps.bus.emit({ type: "live", event: { type: "alert", id: a.id, change, system_ids: view.scope.system_ids } });
  }

  /**
   * Closes the warnings of readings that are gone, unplaced, off or without limits, and opens those whose value has
   * now been out long enough while its device is still fresh (a quiet device opens nothing, and keeps what's open).
   */
  sweep(now: Date): Promise<void> {
    return withActor(SENSOR_CHECK, () => this.sweepAt(now));
  }

  private async sweepAt(now: Date): Promise<void> {
    const open = await this.deps.db
      .select()
      .from(alert)
      .where(and(eq(alert.scopeType, "external"), isNull(alert.closedAt)));
    for (const a of open) {
      const m = await this.reading(a.scopeId);
      if (!checked(m, a.metric)) {
        this.clocks.forget(`external:${a.scopeId}:${a.metric}`);
        await this.apply(a.scopeId, a.metric ?? "", null, now, { why: m ? "no_longer_checked" : "reading_gone" });
      }
    }
    for (const ck of this.clocks.keys()) {
      const [, mappingId, metric] = ck.split(":");
      const m = await this.reading(mappingId!);
      if (!checked(m, metric ?? null)) {
        this.clocks.forget(ck);
        continue;
      }
      const last = this.clocks.last(ck);
      if (!last || last.raw === "ok" || m.lastValue === null) continue;
      if (!mappingFresh(m, m.device.staleAfterS, now)) continue;
      const outFor = EXT_OUT_FOR_MS[m.metric as ExtMetric] ?? 10 * MIN;
      if (this.clocks.confirmed(ck, now, outFor) !== "warn") continue;
      await this.decide(m, ck, m.lastValue, now);
    }
    this.clocks.prune(now);
  }
}
