import {
  type AlertScope,
  type AlertSeverity,
  calibrationKind,
  classify,
  type Level,
  type Limits,
  OUT_FOR_MS,
  ROLE_METRIC,
  type TargetMetric,
} from "@rhizel/shared";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { SENSOR_CHECK, withActor } from "../activity/context.js";
import { clockNow } from "../clock.js";
import type { Config } from "../config.js";
import type { Db, Executor } from "../db/client.js";
import { alert, entity, node, reservoir, task } from "../db/schema.js";
import type { EventBus } from "../events/bus.js";
import type { SampleRow } from "../ingest/writer.js";
import {
  BUS_DISAGREEMENT_GRACE_MS,
  createSafetyEvalState,
  evaluateSafety,
  type SafetyEvalState,
} from "../safety/rules.js";
import { type AlertChange, type AlertRow, alertView, reopenAcked, scopeInfo, syncAlert } from "./alerts.js";
import { Clocks } from "./clock.js";
import { checkHealth, type HealthState } from "./health.js";
import { inUse } from "./inUse.js";
import { isLevelRole, type LevelRole, levelSignal, wasUpBeforeFault } from "./levelFault.js";
import { effectiveLimits } from "./targets.js";

type EngineLog = { warn(obj: object, msg: string): void; debug(obj: object, msg: string): void };

/** pH and EC off target are a task's job (Task 8); the engine tells this hook what the clock confirmed. */
/**
 * `level`: confirmed out (warn/crit), back in range (ok), or "pending": out, but not yet for the whole time — leave
 * what's there alone (a restart starts the clocks again; it must not close anything).
 */
export type AdjustHook = (input: {
  systemId: string;
  metric: "ph" | "ec";
  level: Level | "pending";
  value: number;
  at: Date;
}) => Promise<void>;
/**
 * `level_low` held ("low"), cleared ("ok") or not yet held long enough ("pending"): the top-up task follows it. The
 * engine opens the Urgent alert itself, so the task sends nothing of its own (notify/alerts.ts).
 */
export type LevelHook = (input: { systemId: string; state: "low" | "ok" | "pending"; at: Date }) => Promise<void>;

/**
 * A pot node's moisture or float on a system (MG design, Behaviour): the hook opens and closes the pot's Water /
 * Top up. It gets every quality (an uncalibrated probe must reach it so the pot can say why it isn't watching).
 */
export type PotHook = (input: {
  nodeId: string;
  systemId: string;
  role: "soil_moisture" | "level_pot";
  value: number | null;
  quality: string;
  at: Date;
}) => Promise<void>;

export type EngineDeps = {
  db: Db;
  config: Config;
  bus: EventBus;
  log: EngineLog;
  notify: (a: AlertRow, change: AlertChange) => Promise<void>;
  now?: () => Date;
  onAdjust?: AdjustHook;
  onLevel?: LevelHook;
  onPot?: PotHook;
};

/** What one condition is about and its newest value. */
type Condition = {
  scopeType: AlertScope;
  scopeId: string;
  /** Limits and tasks come from here (a reservoir's own system). */
  systemId: string;
  /** A target metric, or "level_critical" / "level_low". */
  metric: TargetMetric | LevelRole;
  value: number;
  at: Date;
  test: boolean;
  /** The sensor the value came from. */
  nodeId: string;
  entityId: string;
};

const LIMITS_TTL_MS = 60_000;
const LEVEL_LOW_OUT_FOR_MS = 10 * 60_000;
/** A float at the mark bounces: a level alert clears only after the water stays above the mark this long. */
const LEVEL_CLEAR_MS = 2 * 60_000;
const RANK: Record<Level, number> = { ok: 0, warn: 1, crit: 2 };
/** Kinds the value checks own; node health has its own sweep. */
const VALUE_KINDS = ["out_of_range", "level_critical", "level_low"] as const;

type Binding = { targetType: "system" | "reservoir"; targetId: string; role: string };

/**
 * The sensor check (M5a design §1–2): node values against the targets, through the out-since clocks, into alerts
 * (and, through the hooks, tasks). Fed by the event bus as values are stored; `sweep` (every minute) catches what
 * time alone changes and what a target edit or a moved node changes. Nothing here throws into ingest.
 */
export class RulesEngine {
  readonly clocks = new Clocks();
  private conditions = new Map<string, Condition>();
  private chains = new Map<string, Promise<void>>();
  private limits = new Map<string, { at: number; limits: Limits }>();
  private off: (() => void) | null = null;
  /** The server's own view of the broker, for the node health checks. */
  readonly health: HealthState;
  /** Propagation grace timers for WS-BUS-03 bus disagreement. */
  readonly safety: SafetyEvalState;
  /**
   * Checks the bus again when a disagreement's grace runs out: nodes publish `safety` only on a change, so without it
   * a disagreement that simply stays would wait for the next minute sweep to open its alert.
   */
  private disagreeTimer: NodeJS.Timeout | null = null;

  constructor(private readonly deps: EngineDeps) {
    this.health = { startedAt: this.now(), brokerUpSince: null, brokerDownSince: null };
    this.safety = createSafetyEvalState();
  }

  private now(): Date {
    return this.deps.now?.() ?? clockNow();
  }

  start(): void {
    this.off = this.deps.bus.on((e) => {
      if (e.type === "sample") this.queue(`sample:${e.row.nodeId}:${e.row.entityId}`, () => this.onSample(e.row));
      if (e.type === "safety") this.queue(`safety:${e.nodeId}`, () => this.checkSafety(e.at));
      if (e.type === "broker") {
        if (e.up) {
          this.health.brokerUpSince ??= e.at;
          this.health.brokerDownSince = null;
        } else {
          this.health.brokerDownSince ??= e.at;
          this.health.brokerUpSince = null;
        }
      }
    });
  }

  stop(): void {
    this.off?.();
    this.off = null;
    if (this.disagreeTimer) clearTimeout(this.disagreeTimer);
    this.disagreeTimer = null;
  }

  private async checkSafety(at: Date, opts: { includeSweepChecks?: boolean } = {}): Promise<void> {
    for (const r of await evaluateSafety(this.deps.db, this.safety, at, opts)) await this.changed(r.alert, r.change);
    this.armDisagreeTimer(at);
  }

  private armDisagreeTimer(at: Date): void {
    if (this.disagreeTimer || !this.off) return;
    const due = [...this.safety.disagreeSince.values()]
      .map((first) => first + BUS_DISAGREEMENT_GRACE_MS - at.getTime())
      .filter((ms) => ms > 0);
    if (due.length === 0) return;
    this.disagreeTimer = setTimeout(
      () => {
        this.disagreeTimer = null;
        void this.queue("safety:grace", () => this.checkSafety(this.now()));
      },
      Math.min(...due) + 50,
    );
    this.disagreeTimer.unref?.();
  }

  /** Resolves once everything queued so far has been handled (tests, shutdown). */
  async idle(): Promise<void> {
    while (this.chains.size) await Promise.allSettled([...this.chains.values()]);
  }

  /**
   * Resolves once what is queued right now has been handled; checks queued after this call aren't waited for, so it
   * ends under steady traffic (a battery wake's reply waits on this).
   */
  async settled(): Promise<void> {
    await this.chains.get("all")?.catch(() => {});
  }

  /** One check at a time, in arrival order: ingest and the sweep never race on a condition. */
  private queue(key: string, fn: () => Promise<void>): Promise<void> {
    const prev = this.chains.get("all") ?? Promise.resolve();
    const next = prev
      .then(() => withActor(SENSOR_CHECK, fn))
      .catch((err) => this.deps.log.warn({ err: String(err), key }, "sensor check failed"));
    this.chains.set("all", next);
    void next.finally(() => {
      if (this.chains.get("all") === next) this.chains.delete("all");
    });
    return next;
  }

  private async binding(nodeId: string, entityId: string): Promise<Binding | null> {
    const rows = (await this.deps.db.execute(sql`
      SELECT target_type, target_id, role FROM binding
      WHERE node_id = ${nodeId} AND entity_id = ${entityId} AND valid_to IS NULL LIMIT 1`)) as unknown as {
      target_type: "system" | "reservoir";
      target_id: string;
      role: string;
    }[];
    const b = rows[0];
    return b ? { targetType: b.target_type, targetId: b.target_id, role: b.role } : null;
  }

  private async limitsFor(systemId: string, metric: TargetMetric): Promise<Limits> {
    const key = `${systemId}:${metric}`;
    const hit = this.limits.get(key);
    const age = hit ? this.now().getTime() - hit.at : -1;
    // A negative age: the development clock was set back (dev/clock.ts).
    if (hit && age >= 0 && age < LIMITS_TTL_MS) return hit.limits;
    const { limits } = await effectiveLimits(this.deps.db, systemId, metric);
    this.limits.set(key, { at: this.now().getTime(), limits });
    return limits;
  }

  private async onSample(row: SampleRow): Promise<void> {
    // Immediate WS-DET-03 probe open-circuit/fault evaluation for leak probes on attached nodes.
    if (row.quality === "fault" || row.quality === "ok") {
      const [ent] = await this.deps.db
        .select({ class: entity.class, status: node.status })
        .from(entity)
        .innerJoin(node, eq(node.id, entity.nodeId))
        .where(and(eq(entity.nodeId, row.nodeId), eq(entity.entityId, row.entityId), isNull(entity.goneAt)));
      if (ent?.class === "leak" && ent.status === "attached") {
        const info = await scopeInfo(this.deps.db, "node", row.nodeId);
        const r = await syncAlert(
          this.deps.db,
          { scopeType: "node", scopeId: row.nodeId, kind: "probe_fault", metric: row.entityId },
          row.quality === "fault" ? { severity: "critical", value: null, limit: null, test: info.test } : null,
          this.now(),
          { quality: row.quality },
        );
        if (r) await this.changed(r.alert, r.change);
      }
    }
    const b = await this.binding(row.nodeId, row.entityId);
    if (!b) return;
    // Track uncalibrated probe alerts on bound calibratable sensors (M5b §3.5).
    if (calibrationKind({ id: row.entityId })) {
      if (row.quality === "uncalibrated" || row.quality === "ok") {
        const info = await scopeInfo(this.deps.db, "node", row.nodeId);
        const r = await syncAlert(
          this.deps.db,
          { scopeType: "node", scopeId: row.nodeId, kind: "uncalibrated", metric: row.entityId },
          row.quality === "uncalibrated" ? { severity: "warning", value: null, limit: null, test: info.test } : null,
          this.now(),
          { quality: row.quality },
        );
        if (r) await this.changed(r.alert, r.change);
      }
    }
    // Pot readings are care, never an alert: neither role is in the metric map below, so no alert logic is skipped.
    // Before the quality check so an uncalibrated probe still reaches the hook.
    if (b.targetType === "system" && (b.role === "soil_moisture" || b.role === "level_pot")) {
      await this.deps.onPot?.({
        nodeId: row.nodeId,
        systemId: b.targetId,
        role: b.role,
        value: row.value ?? null,
        quality: row.quality ?? "ok", // the column's default, what was stored
        at: new Date(row.time as Date),
      });
      return;
    }
    if (isLevelRole(b.role) && row.entityId !== "level_pot") await this.onLevelQuality(row, b, b.role);
    if (row.quality !== "ok" || row.value === null || row.value === undefined) return;
    if ((b.targetType as string) === "rack") return;
    const metric = ROLE_METRIC[b.role] ?? (isLevelRole(b.role) ? b.role : null);
    if (!metric) return;
    // WS-DET-04: a pot float is never a safety level, even if a binding made before the guard says so.
    if (row.entityId === "level_pot" && isLevelRole(metric)) return;
    let systemId = b.targetId;
    if (b.targetType === "reservoir") {
      const [r] = await this.deps.db
        .select({ systemId: reservoir.systemId })
        .from(reservoir)
        .where(eq(reservoir.id, b.targetId));
      if (!r) return;
      systemId = r.systemId;
    }
    if (!(await inUse(this.deps.db, b.targetType, b.targetId))) return;
    const scopeType: AlertScope = b.targetType;
    const key = `${scopeType}:${b.targetId}:${metric}`;
    const at = new Date(row.time as Date);
    const prev = this.conditions.get(key);
    if (prev && prev.at > at) return; // an older value a battery node sent late
    const info = await scopeInfo(this.deps.db, scopeType, b.targetId);
    const cond: Condition = {
      scopeType,
      scopeId: b.targetId,
      systemId,
      metric,
      value: row.value,
      at,
      test: info.test,
      nodeId: row.nodeId,
      entityId: row.entityId,
    };
    this.conditions.set(key, cond);
    if (isLevelRole(metric) && !row.value) await this.lowAgain(cond, metric);
    await this.feedAndCheck(key, cond, at);
  }

  /**
   * A bound level sensor's fault or good value. A fault stops the wait before a low-water alert closes: the water
   * can't be called back to normal by a sensor that no longer knows. A good value closes the sensor's own fault
   * alert; the minute sweep opens it (levelFault.ts).
   */
  private async onLevelQuality(row: SampleRow, b: Binding, role: LevelRole): Promise<void> {
    if (row.quality === "fault") {
      const key = `${b.targetType}:${b.targetId}:${role}`;
      const c = this.conditions.get(key);
      const same = c?.nodeId === row.nodeId && c.entityId === row.entityId && c.at <= new Date(row.time as Date);
      if (same && this.clocks.last(key)?.raw === "ok") this.dropCondition(key);
      return;
    }
    if (row.quality !== "ok" || row.value === null || row.value === undefined) return;
    // The stored signals decide: a good value a battery node sent late doesn't clear a newer fault.
    const now = this.now();
    if ((await levelSignal(this.deps.db, row.nodeId, row.entityId, now)).state !== "ok") return;
    const r = await syncAlert(
      this.deps.db,
      { scopeType: "node", scopeId: row.nodeId, kind: "level_fault", metric: row.entityId },
      null,
      now,
      { quality: "ok" },
    );
    if (r) await this.changed(r.alert, r.change);
  }

  /** Low again after a fault held the alert open: a "Got it" from before the refill doesn't silence it. */
  private async lowAgain(c: Condition, kind: LevelRole): Promise<void> {
    if (!(await wasUpBeforeFault(this.deps.db, c.nodeId, c.entityId, c.at))) return;
    const r = await reopenAcked(
      this.deps.db,
      { scopeType: c.scopeType, scopeId: c.scopeId, kind, metric: null },
      { value: c.value },
    );
    if (r) await this.changed(r.alert, r.change);
  }

  /** Forgets a condition: nothing opens or closes for it until its sensor's next good value. */
  private dropCondition(key: string): void {
    this.conditions.delete(key);
    this.clocks.forget(key);
  }

  private async rawLevel(c: Condition, current: Level): Promise<Level> {
    // Water level floats: true = water above the mark (03 §3), so false is the alarm.
    if (c.metric === "level_critical") return c.value ? "ok" : "crit";
    if (c.metric === "level_low") return c.value ? "ok" : "warn";
    return classify(c.value, await this.limitsFor(c.systemId, c.metric), current);
  }

  /**
   * The level the hysteresis starts from: what the clock was last fed, or after a restart (empty clocks) the open
   * alert's severity, so a value inside the margin doesn't close or re-open what's already open.
   */
  private async current(key: string, c: Condition): Promise<Level> {
    const last = this.clocks.last(key)?.raw;
    if (last) return last;
    if (isLevelRole(c.metric)) return "ok";
    const open = await this.openSeverity(c);
    if (open) return open;
    if (c.metric !== "ph" && c.metric !== "ec") return "ok";
    // pH / EC off target is a task, not an alert: an open adjust task means it was out.
    const [t] = await this.deps.db
      .select({ id: task.id })
      .from(task)
      .where(
        and(
          eq(task.scopeType, "system"),
          eq(task.scopeId, c.systemId),
          eq(task.kind, c.metric === "ph" ? "ph_adjust" : "ec_adjust"),
          eq(task.source, "reading"),
          inArray(task.state, ["open", "snoozed"]),
        ),
      )
      .limit(1);
    return t ? "warn" : "ok";
  }

  private async feedAndCheck(key: string, c: Condition, at: Date): Promise<void> {
    const raw = await this.rawLevel(c, await this.current(key, c));
    this.clocks.feed(key, raw, at);
    // How long it has been out counts up to the value's own time: a reading a battery node buffered for hours
    // isn't "out for" those hours. The minute sweep checks against now.
    const now = this.now();
    await this.evaluate(key, c, now, at < now ? at : now);
  }

  private outFor(c: Condition): number {
    if (c.metric === "level_critical") return 0;
    if (c.metric === "level_low") return LEVEL_LOW_OUT_FOR_MS;
    return OUT_FOR_MS[c.metric];
  }

  /**
   * Going up needs the level held for the metric's whole time; coming down follows the raw level at once (it already
   * has the hysteresis). Out but not yet long enough is "pending": nothing opens and nothing open closes, so a
   * restart (empty clocks) or a node that has only just agreed changes nothing.
   */
  private async evaluate(key: string, c: Condition, now: Date, asOf: Date = now): Promise<void> {
    const outFor = this.outFor(c);
    const raw = this.clocks.last(key)?.raw ?? "ok";
    const confirmed = this.clocks.confirmed(key, asOf, outFor);
    // The sensor read fine and then faulted (a `fault` event comes with no value): leave what's open alone.
    if (
      isLevelRole(c.metric) &&
      raw === "ok" &&
      (await levelSignal(this.deps.db, c.nodeId, c.entityId, now)).state === "fault"
    ) {
      this.dropCondition(key);
      return;
    }
    const step: Level | "pending" = raw === "ok" ? "ok" : confirmed !== "ok" ? confirmed : "pending";
    if (c.metric === "level_low") {
      // The alert first: a task that fails to open must not hide it. Only the task closes without the clear time.
      const cleared = step === "ok" && this.clocks.okFor(key, asOf) >= LEVEL_CLEAR_MS;
      if (cleared || (step !== "ok" && step !== "pending"))
        await this.apply({ ...c, kind: "level_low", metric: null }, cleared ? null : "critical", null, outFor);
      await this.deps.onLevel?.({
        systemId: c.systemId,
        state: step === "ok" ? "ok" : step === "pending" ? "pending" : "low",
        at: now,
      });
      return;
    }
    if (c.metric === "level_critical") {
      if (raw === "ok" && this.clocks.okFor(key, asOf) < LEVEL_CLEAR_MS) return;
      await this.apply({ ...c, kind: "level_critical", metric: null }, raw === "crit" ? "critical" : null, null, 0);
      return;
    }
    const limits = await this.limitsFor(c.systemId, c.metric);
    if (c.metric === "ph" || c.metric === "ec") {
      await this.deps.onAdjust?.({ systemId: c.systemId, metric: c.metric, level: step, value: c.value, at: now });
      // Off target opens the task; only a critical band the grower set opens an alert (design §2).
      if (step === "pending") return;
      const crit = step === "crit" ? limitOf(c.value, limits, "crit") : null;
      await this.apply({ ...c, kind: "out_of_range" }, crit === null ? null : "critical", crit, outFor);
      return;
    }
    let level: Level;
    if (step !== "pending") level = step;
    else {
      // Not yet long enough: an open alert above the raw level comes down to it; otherwise leave it.
      const open = await this.openSeverity(c);
      if (!open || RANK[open] <= RANK[raw]) return;
      level = raw;
    }
    const severity: AlertSeverity | null = level === "crit" ? "critical" : level === "warn" ? "warning" : null;
    const limit = level === "ok" ? null : limitOf(c.value, limits, level);
    await this.apply({ ...c, kind: "out_of_range" }, severity, limit, outFor);
  }

  private async openSeverity(c: Condition): Promise<Level | null> {
    const [a] = await this.deps.db
      .select({ severity: alert.severity })
      .from(alert)
      .where(
        and(
          eq(alert.scopeType, c.scopeType),
          eq(alert.scopeId, c.scopeId),
          eq(alert.kind, "out_of_range"),
          eq(alert.metric, c.metric),
          isNull(alert.closedAt),
        ),
      );
    return a ? (a.severity === "critical" ? "crit" : "warn") : null;
  }

  private async apply(
    c: Omit<Condition, "metric"> & { metric: string | null; kind: (typeof VALUE_KINDS)[number] },
    severity: AlertSeverity | null,
    limit: number | null,
    outForMs: number,
  ): Promise<void> {
    const now = this.now();
    const r = await syncAlert(
      this.deps.db,
      { scopeType: c.scopeType, scopeId: c.scopeId, kind: c.kind, metric: c.metric },
      severity ? { severity, value: c.value, limit, test: c.test } : null,
      now,
      { value: c.value, ...(limit !== null && { limit }), out_for_min: Math.round(outForMs / 60_000) },
    );
    if (r) await this.changed(r.alert, r.change);
  }

  /** After an alert changed: the notification (never fatal; none when `silent`) and the open apps. */
  async changed(a: AlertRow, change: AlertChange, silent = false): Promise<void> {
    try {
      if (!silent) await this.deps.notify(a, change);
    } catch (err) {
      this.deps.log.warn({ err: String(err), alert: a.id }, "alert notification failed");
    }
    const view = await alertView(this.deps.db, a);
    this.deps.bus.emit({ type: "live", event: { type: "alert", id: a.id, change, system_ids: view.scope.system_ids } });
  }

  /**
   * Every minute: limits read again (a target edit), every condition re-checked against time, and the value
   * alerts whose sensor is no longer bound there (the node moved or was detached) closed.
   */
  async sweep(now: Date): Promise<void> {
    this.limits.clear();
    for (const [key, c] of [...this.conditions]) {
      await this.queue(key, async () => {
        if (!(await boundHere(this.deps.db, c.scopeType as "system" | "reservoir", c.scopeId, rolesOf(c.metric)))) {
          // The node moved or was detached: nothing more happens here, and what it had opened closes.
          this.dropCondition(key);
          if (c.metric === "ph" || c.metric === "ec")
            await this.deps.onAdjust?.({
              systemId: c.systemId,
              metric: c.metric,
              level: "ok",
              value: c.value,
              at: now,
            });
          if (c.metric === "level_low") await this.deps.onLevel?.({ systemId: c.systemId, state: "ok", at: now });
          return;
        }
        const raw = await this.rawLevel(c, await this.current(key, c));
        if (raw !== this.clocks.last(key)?.raw) this.clocks.feed(key, raw, now);
        await this.evaluate(key, c, now);
      });
    }
    await this.queue("sweep:unbound", () => this.closeUnbound(now));
    await this.queue("sweep:health", async () => {
      for (const r of await checkHealth(this.deps.db, this.health, now)) await this.changed(r.alert, r.change);
    });
    await this.queue("sweep:safety", () => this.checkSafety(now, { includeSweepChecks: true }));
    this.clocks.prune(now);
    for (const [k, c] of this.conditions) if (now.getTime() - c.at.getTime() > 86_400_000) this.conditions.delete(k);
  }

  private async closeUnbound(now: Date): Promise<void> {
    const open = await this.deps.db
      .select()
      .from(alert)
      .where(and(isNull(alert.closedAt), inArray(alert.kind, [...VALUE_KINDS])));
    for (const a of open) {
      // External readings' warnings are external/limits.ts's own (MQ): never closed (or opened) here.
      if (a.scopeType === "node" || a.scopeType === "external") continue;
      const metric = isLevelRole(a.kind) ? a.kind : a.metric;
      const roles = rolesOf(metric);
      if (await boundHere(this.deps.db, a.scopeType as "system" | "reservoir", a.scopeId, roles)) continue;
      const key = `${a.scopeType}:${a.scopeId}:${metric}`;
      this.dropCondition(key);
      const r = await syncAlert(
        this.deps.db,
        { scopeType: a.scopeType as AlertScope, scopeId: a.scopeId, kind: a.kind as "out_of_range", metric: a.metric },
        null,
        now,
        { unbound: true },
      );
      // Nothing measures the level here any more: unknown is not "back to normal", so that isn't sent.
      if (r) await this.changed(r.alert, r.change, isLevelRole(a.kind));
    }
  }
}

/** The binding roles that measure a condition's metric. */
function rolesOf(metric: string | null): string[] {
  if (isLevelRole(metric)) return [metric];
  return Object.entries(ROLE_METRIC)
    .filter(([, m]) => m === metric)
    .map(([r]) => r);
}

/** Something still measures this here, for a system in use. */
async function boundHere(db: Executor, type: "system" | "reservoir", id: string, roles: string[]): Promise<boolean> {
  if (!roles.length) return false;
  const rows = (await db.execute(sql`
    SELECT 1 FROM binding WHERE valid_to IS NULL AND target_type = ${type} AND target_id = ${id}
      AND role IN (${sql.join(
        roles.map((r) => sql`${r}`),
        sql`, `,
      )}) LIMIT 1`)) as unknown as unknown[];
  return rows.length > 0 && (await inUse(db, type, id));
}

/** The limit a value is past at this level (the nearer side). */
function limitOf(value: number, l: Limits, level: Level): number | null {
  const [lo, hi] = level === "crit" ? [l.crit_min, l.crit_max] : [l.min, l.max];
  if (hi !== undefined && value > hi) return hi;
  if (lo !== undefined && value < lo) return lo;
  // Inside by less than the hysteresis margin: still the side it went out on.
  if (hi !== undefined && lo !== undefined) return Math.abs(value - hi) < Math.abs(value - lo) ? hi : lo;
  return hi ?? lo ?? null;
}
