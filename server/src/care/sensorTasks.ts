import { addDays, type CareKind, type Level, type LiveEvent, PASSIVE_POT_TYPES, todayIn } from "@rhizel/shared";
import { and, desc, eq, gt, inArray, isNull, or, sql } from "drizzle-orm";
import { SENSOR_CHECK } from "../activity/context.js";
import { record } from "../activity/record.js";
import type { Config } from "../config.js";
import type { Db, Executor } from "../db/client.js";
import { maintenance, product, productUse, system, task } from "../db/schema.js";
import { systemLitres } from "../gear/dose.js";
import { lastPotLog } from "../nodes/pot.js";
import type { AdjustHook, LevelHook } from "../rules/engine.js";
import { effectiveLimits } from "../rules/targets.js";
import { timezoneFor } from "../settings/service.js";
import { scopeTarget } from "./logs.js";
import { topUpLitres } from "./tasks.js";

/** After the grower closes a sensor task (done, skip, or a hand reading), the same one waits this long (mixing). */
const PAUSE_MS = 30 * 60_000;
const DAY_MS = 86_400_000;
const LABEL = { ph: "pH", ec: "EC" } as const;
const KIND = { ph: "ph_adjust", ec: "ec_adjust" } as const;
const CALIBRATE = "the pen and the node disagree: calibrate the probe";

const fmt = (v: number) => String(Math.round(v * 100) / 100);
export const one = (v: number) => String(Math.round(v * 10) / 10);

export type Emit = (e: LiveEvent) => void;

const openWhere = (systemId: string, kind: CareKind) =>
  and(
    eq(task.scopeType, "system"),
    eq(task.scopeId, systemId),
    eq(task.kind, kind),
    eq(task.source, "reading"),
    or(eq(task.state, "open"), eq(task.state, "snoozed")),
  );

/**
 * Closed by the grower within the pause (the water is still mixing), or, on a passive pot only (MG design: by the
 * pot's kind), any care log of the kind on the system or a plant in it within the pause: a log starts the same pause
 * as a close. A reservoir's pH, EC and top-up tasks pause only after a close, as before.
 */
export async function paused(db: Executor, systemId: string, kind: CareKind, now: Date): Promise<boolean> {
  const [sys] = await db.select({ type: system.type }).from(system).where(eq(system.id, systemId));
  if ((PASSIVE_POT_TYPES as readonly string[]).includes(sys?.type ?? "")) {
    // Only logs up to the reading: a reading taken before a log is the pot hooks' own guard.
    const logged = await lastPotLog(db, systemId, kind, now);
    if (logged && logged.getTime() > now.getTime() - PAUSE_MS) return true;
  }
  const [last] = await db
    .select({ id: task.id })
    .from(task)
    .where(
      and(
        eq(task.scopeType, "system"),
        eq(task.scopeId, systemId),
        eq(task.kind, kind),
        eq(task.source, "reading"),
        inArray(task.closedBy, ["grower", "reading"]),
        gt(task.doneAt, new Date(now.getTime() - PAUSE_MS)),
      ),
    )
    .limit(1);
  return !!last;
}

/** Hand readings that closed what the node opened (the pen and the node disagreeing), in the last day. */
async function penCloses(db: Executor, systemId: string, kind: CareKind, now: Date): Promise<number> {
  const rows = (await db.execute(sql`
    SELECT count(*)::int AS n FROM task t
    WHERE t.scope_type = 'system' AND t.scope_id = ${systemId} AND t.kind = ${kind} AND t.source = 'reading'
      AND t.closed_by = 'reading' AND t.done_at > ${new Date(now.getTime() - DAY_MS).toISOString()}::timestamptz
      AND EXISTS (SELECT 1 FROM activity a WHERE a.action = 'task.open' AND a.entry_type = 'task'
                  AND a.entry_id = t.id::text AND a.actor_label = ${SENSOR_CHECK.label})`)) as unknown as {
    n: number;
  }[];
  return rows[0]?.n ?? 0;
}

/**
 * "about 1.2 ml pH Down for 18 L": the first pH product of the right way on the shelf, at its dose per litre,
 * else the amount used last time it went into this system. Null when there's nothing to go on.
 */
async function phDoseText(db: Executor, systemId: string, value: number, max: number): Promise<string | null> {
  const role = value > max ? "ph_down" : "ph_up";
  const [p] = await db
    .select()
    .from(product)
    .where(and(eq(product.productRole, role), isNull(product.archivedAt)))
    .orderBy(product.name)
    .limit(1);
  if (!p) return null;
  const litres = await systemLitres(db, systemId);
  let amount: number | null = p.dosePerL && litres ? p.dosePerL * litres : null;
  if (amount === null) {
    const [last] = await db
      .select({ amount: productUse.amount })
      .from(productUse)
      .innerJoin(maintenance, eq(maintenance.id, productUse.maintenanceId))
      .where(
        and(
          eq(productUse.productId, p.id),
          eq(maintenance.scopeType, "system"),
          eq(maintenance.scopeId, systemId),
          eq(maintenance.kind, "ph_adjust"),
        ),
      )
      .orderBy(desc(maintenance.time))
      .limit(1);
    amount = last?.amount ?? null;
  }
  if (!amount) return null;
  return `about ${one(amount)} ${p.unit} ${p.name}${litres ? ` for ${one(litres)} L` : ""}`;
}

/** Opens a reading task on the system, due today or `dueInDays` from today. No-op when one is already open. */
export async function open(
  db: Executor,
  config: Config,
  systemId: string,
  kind: CareKind,
  metric: string,
  text: string,
  reason: Record<string, unknown>,
  emit?: Emit,
  dueInDays = 0,
) {
  const today = todayIn(await timezoneFor(db, config));
  const due = dueInDays > 0 ? addDays(today, dueInDays) : today;
  const [row] = await db
    .insert(task)
    .values({ scopeType: "system", scopeId: systemId, kind, due, source: "reading", metric, text })
    .onConflictDoNothing()
    .returning({ id: task.id });
  if (!row) return;
  await record(db, {
    action: "task.open",
    ...(await scopeTarget(db, { type: "system", id: systemId })),
    entry: { type: "task", id: row.id },
    data: { kind, text },
    reason,
  });
  emit?.({ type: "task", id: row.id, change: "opened", system_id: systemId });
}

/** Closes the system's open reading task of `kind` as the sensor; returns the closed ids. */
export async function close(
  db: Executor,
  systemId: string,
  kind: CareKind,
  at: Date,
  reason: Record<string, unknown>,
  emit?: Emit,
) {
  const closed = await db
    .update(task)
    .set({ state: "done", doneAt: at, closedBy: "sensor" })
    .where(openWhere(systemId, kind))
    .returning({ id: task.id });
  for (const c of closed) {
    await record(db, {
      action: "task.close",
      ...(await scopeTarget(db, { type: "system", id: systemId })),
      entry: { type: "task", id: c.id },
      data: { kind },
      reason,
    });
    emit?.({ type: "task", id: c.id, change: "closed", system_id: systemId });
  }
  return closed.map((c) => c.id);
}

/**
 * The engine's hooks (M5a design §2): node pH/EC open and close the same adjust tasks a hand reading does, after
 * the "out for" time and with hysteresis; `level_low` opens and closes a top-up. Both wait 30 minutes after the
 * grower closed one. They run as the sensor check.
 */
export function sensorHooks(db: Db, config: Config, emit?: Emit): { onAdjust: AdjustHook; onLevel: LevelHook } {
  const onAdjust: AdjustHook = async ({ systemId, metric, level, value, at }) => {
    const kind = KIND[metric];
    const { limits } = await effectiveLimits(db, systemId, metric);
    const range = limits.min !== undefined && limits.max !== undefined ? { min: limits.min, max: limits.max } : null;
    const reason = { metric, value, range, via: "node" };
    if (level === "pending") return;
    if (level === ("ok" satisfies Level) || !range) {
      await close(db, systemId, kind, at, reason, emit);
      return;
    }
    const [existing] = await db.select({ id: task.id, text: task.text }).from(task).where(openWhere(systemId, kind));
    const parts = [`${LABEL[metric]} ${fmt(value)} · target ${fmt(range.min)}–${fmt(range.max)}`];
    if (metric === "ph") {
      const dose = await phDoseText(db, systemId, value, range.max);
      if (dose) parts.push(dose);
    }
    if (existing) {
      // Keeps the newest value in the text; no activity line per sample.
      const hint = existing.text?.includes(CALIBRATE) ? [CALIBRATE] : [];
      const text = [...parts, ...hint].join(" · ");
      if (existing.text !== text) await db.update(task).set({ text }).where(eq(task.id, existing.id));
      return;
    }
    if (await paused(db, systemId, kind, at)) return;
    if ((await penCloses(db, systemId, kind, at)) >= 2) parts.push(CALIBRATE);
    await open(db, config, systemId, kind, metric, parts.join(" · "), reason, emit);
  };

  const onLevel: LevelHook = async ({ systemId, state, at }) => {
    if (state === "pending") return;
    if (state === "ok") {
      await close(db, systemId, "top_up", at, { metric: "level_low", state: "ok", via: "node" }, emit);
      return;
    }
    const [existing] = await db.select({ id: task.id }).from(task).where(openWhere(systemId, "top_up"));
    if (existing || (await paused(db, systemId, "top_up", at))) return;
    const l = (await topUpLitres(db))({ type: "system", id: systemId });
    const text = l === null ? "Level is low" : `Level is low · about ${one(l)} L`;
    await open(db, config, systemId, "top_up", "level", text, { metric: "level_low", state: "low", via: "node" }, emit);
  };
  return { onAdjust, onLevel };
}
