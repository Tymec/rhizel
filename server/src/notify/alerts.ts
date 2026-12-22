import {
  type AlertKind,
  type AlertScope,
  type AlertSeverity,
  addDays,
  alertMessage,
  alertStaysWhileAway,
  alertTopic,
  CARE_KIND_WORDS,
  type CareKind,
  inQuietHours,
  isAway,
  isLeakClassAlert,
  localClock,
  type Message,
  type Settings,
  staysWhileAway,
  todayIn,
} from "@rhizel/shared";
import { and, eq, gte, isNotNull, isNull, like, lte, sql } from "drizzle-orm";
import type { Config } from "../config.js";
import type { Executor } from "../db/client.js";
import { alert, notifyLog, system, task } from "../db/schema.js";
import { type AlertChange, type AlertRow, alertView, scopeInfo } from "../rules/alerts.js";
import { getSettings } from "../settings/service.js";
import { dispatch } from "./dispatch.js";

/** Urgent alerts come back every 30 min until someone says "Got it" (design §3). */
const URGENT_REPEAT_MS = 30 * 60_000;
/** Leak-class safety criticals repeat every 5 min until acknowledged (WS-ALR-01). */
const LEAK_REPEAT_MS = 5 * 60_000;
const repeatMsFor = (a: Pick<AlertRow, "kind" | "severity">) =>
  isLeakClassAlert(typed(a)) ? LEAK_REPEAT_MS : URGENT_REPEAT_MS;
/** A sensor task held by quiet hours is still worth sending the next morning only if it's this fresh. */
const TASK_FRESH_MS = 24 * 3600_000;
/** A send that reached no destination is tried again this often; Warnings and Node health give up after an hour of it. */
const RETRY_MS = 5 * 60_000;
const HELD_TRIES = 12;
/** Water above the critical mark is usually being refilled: this long to pass the low mark too before that one speaks. */
const REFILL_MS = 5 * 60_000;

const quietNow = (s: Settings, now: Date) => inQuietHours(localClock(now, s.timezone).time, s.quiet_hours);
const mayNotify = (s: Settings, test: boolean) => !test || s.notify_test_systems;
const sentOk = (r: Record<string, string>) => Object.values(r).includes("ok");

const typed = (a: Pick<AlertRow, "kind" | "severity">) => ({
  kind: a.kind as AlertKind,
  severity: a.severity as AlertSeverity,
});
/** Away mode holds this alert's notification until the grower is back. */
const heldByAway = (s: Settings, a: AlertRow, now: Date) =>
  isAway(s.away, todayIn(s.timezone, now)) && !alertStaysWhileAway(typed(a));

/** The other level mark's open alert on the same water: one of the two speaks, the critical one. */
async function openLevelAlert(db: Executor, a: AlertRow, kind: AlertKind): Promise<AlertRow | null> {
  const open = await db
    .select()
    .from(alert)
    .where(and(eq(alert.kind, kind), eq(alert.test, a.test), isNull(alert.closedAt)));
  const same = open.find((x) => x.scopeType === a.scopeType && x.scopeId === a.scopeId);
  if (same) return same;
  // One mark may be bound to the reservoir and the other to its system. Two reservoirs are never the same water.
  const owner = async (x: AlertRow) => (await scopeInfo(db, x.scopeType as AlertScope, x.scopeId)).ownerSystemId;
  for (const x of open) {
    if (x.scopeType === a.scopeType) continue;
    const mine = await owner(a);
    if (mine && mine === (await owner(x))) return x;
  }
  return null;
}
/** A low-water alert is quiet while the critical one is open for the same water and can speak for it. */
export async function quietedByCritical(db: Executor, a: AlertRow): Promise<boolean> {
  if (a.kind !== "level_low") return false;
  const crit = await openLevelAlert(db, a, "level_critical");
  return !!crit && !(await inFault(db, crit));
}

/** A critical alert whose own sensor is in fault can't tell that the water came back, so it speaks for nothing. */
async function inFault(db: Executor, crit: AlertRow): Promise<boolean> {
  const rows = (await db.execute(sql`
    SELECT 1 FROM binding b
    JOIN alert f ON f.kind = 'level_fault' AND f.closed_at IS NULL
      AND f.scope_type = 'node' AND f.scope_id = b.node_id AND f.metric = b.entity_id
    WHERE b.valid_to IS NULL AND b.role = 'level_critical'
      AND b.target_type = ${crit.scopeType} AND b.target_id = ${crit.scopeId}
    LIMIT 1`)) as unknown as unknown[];
  return rows.length > 0;
}

async function send(db: Executor, config: Config, a: AlertRow, closed = false): Promise<boolean> {
  const m = alertMessage(await alertView(db, a), { baseUrl: config.publicBaseUrl, closed });
  return sentOk(await dispatch(db, config, m));
}

/**
 * What an alert change sends (design §3): Urgent at once, quiet hours or not; Warnings and Node health at once
 * outside quiet hours, else held for the morning. While away, what can wait is held until the grower is back. Low and
 * critical water on the same reservoir send as one: the critical alert speaks while it is open. A lowered alert sends
 * nothing; a closed one only when it was an Urgent the grower heard about ("back to 24.8 °C"). Test systems stay quiet
 * unless Settings › Developer says so.
 */
export async function notifyAlert(
  db: Executor,
  config: Config,
  a: AlertRow,
  change: AlertChange,
  now: Date,
): Promise<void> {
  const s = await getSettings(db, config);
  if (!mayNotify(s, a.test)) return;
  if (change === "closed") {
    // Whoever heard it was urgent hears it's over, even if it came down to a warning first.
    if (!a.urgentSent) return;
    const other =
      a.kind === "level_low" || a.kind === "level_critical"
        ? await openLevelAlert(db, a, a.kind === "level_low" ? "level_critical" : "level_low")
        : null;
    // The water is still low by the other mark: that alert says when it's back to normal.
    if (other)
      await db
        .update(alert)
        .set({
          urgentSent: true,
          ...(other.kind === "level_low" && {
            notifiedAt: new Date(now.getTime() - URGENT_REPEAT_MS + REFILL_MS),
          }),
        })
        .where(eq(alert.id, other.id));
    else await send(db, config, a, true);
    return;
  }
  if (change === "lowered") return;
  const urgent = alertTopic(typed(a)) === "urgent";
  if (await quietedByCritical(db, a)) {
    // Due for its repeat, so the sweep sends it as soon as the critical alert is gone, if the water is still low.
    await db
      .update(alert)
      .set({ notifiedAt: new Date(now.getTime() - URGENT_REPEAT_MS) })
      .where(eq(alert.id, a.id));
    return;
  }
  if (!urgent && (quietNow(s, now) || heldByAway(s, a, now))) {
    await db.update(alert).set({ heldAt: now }).where(eq(alert.id, a.id));
    return;
  }
  if (await send(db, config, a))
    await db
      .update(alert)
      .set({ notifiedAt: now, heldAt: null, ...(urgent && { urgentSent: true }) })
      .where(eq(alert.id, a.id));
  // Reached nobody: Urgent comes back through its repeat in 5 min; the others through the held queue.
  else if (urgent)
    await db
      .update(alert)
      .set({ notifiedAt: new Date(now.getTime() - repeatMsFor(a) + RETRY_MS) })
      .where(eq(alert.id, a.id));
  else await db.update(alert).set({ heldAt: now }).where(eq(alert.id, a.id));
}

async function taskMessage(db: Executor, config: Config, t: typeof task.$inferSelect): Promise<Message | null> {
  const [s] = await db.select({ name: system.name }).from(system).where(eq(system.id, t.scopeId));
  if (!s) return null;
  const base = config.publicBaseUrl.replace(/\/+$/, "");
  return {
    title: "To do",
    body: `${s.name}: ${CARE_KIND_WORDS[t.kind as CareKind]}${t.text ? ` · ${t.text}` : ""}`,
    url: `${base}/?task=${encodeURIComponent(t.id)}`,
    level: "normal",
    tag: `task-${t.id}`,
    topic: "sensor_tasks",
  };
}

/** Counts one more failed try of a held alert; false once it had its hour. Time held by the night or away isn't counted. */
async function mayRetryHeld(db: Executor, alertId: string, now: Date): Promise<boolean> {
  const [log] = await db
    .insert(notifyLog)
    .values({ key: heldKey(alertId), state: "failed", attempts: 1, updatedAt: now })
    .onConflictDoUpdate({
      target: notifyLog.key,
      set: { attempts: sql`${notifyLog.attempts} + 1`, updatedAt: now },
    })
    .returning({ attempts: notifyLog.attempts });
  return log!.attempts < HELD_TRIES;
}

const heldKey = (id: string) => `held-alert:${id}`;
const taskKey = (id: string) => `sensor-task:${id}`;

/**
 * The top-up a node's low mark opened (care/sensorTasks.ts, `onLevel`) comes with an Urgent alert: a destination that
 * gets Urgent hears that one message, and only one without it gets the task.
 */
const saidBy = (t: typeof task.$inferSelect): "urgent" | undefined =>
  t.kind === "top_up" && t.source === "reading" && t.metric === "level" ? "urgent" : undefined;

/**
 * Away mode holds back care reminders, never a safety check (spec 06) or a top-up a sensor asked for. A reminder that
 * came due while away isn't sent afterwards either: Today's Catch up lists it.
 */
function pausedByAway(s: Settings, t: typeof task.$inferSelect, now: Date): boolean {
  if (!s.away || staysWhileAway({ kind: t.kind as CareKind, source: t.source })) return false;
  return isAway(s.away, todayIn(s.timezone, now)) || (t.due >= s.away.from && t.due <= s.away.until);
}

/**
 * A node made a task due: "Sensor tasks" hear about it once, after quiet hours if need be. A task due on a later day
 * (a pot trigger's rest days) says nothing yet: the sweep sends it on its day.
 */
export async function notifySensorTask(db: Executor, config: Config, taskId: string, now: Date): Promise<void> {
  const [t] = await db.select().from(task).where(eq(task.id, taskId));
  if (t?.scopeType !== "system") return;
  const s = await getSettings(db, config);
  if (t.due > todayIn(s.timezone, now) || pausedByAway(s, t, now)) return;
  const [sys] = await db.select({ isTest: system.isTest }).from(system).where(eq(system.id, t.scopeId));
  if (!mayNotify(s, !!sys?.isTest)) return;
  const key = taskKey(taskId);
  const [log] = await db.select().from(notifyLog).where(eq(notifyLog.key, key));
  if (log) return;
  if (quietNow(s, now)) {
    await db.insert(notifyLog).values({ key, state: "held", updatedAt: now }).onConflictDoNothing();
    return;
  }
  const m = await taskMessage(db, config, t);
  if (!m) return;
  const r = await dispatch(db, config, m, saidBy(t));
  await db
    .insert(notifyLog)
    .values({ key, state: sentOk(r) ? "sent" : "failed", attempts: 1, updatedAt: now, detail: r })
    .onConflictDoNothing();
}

/**
 * Every minute: Urgent repeats, and once quiet hours (or the time away) are over, what they held (alerts still open,
 * sensor tasks still open and fresh). Whatever closed meanwhile sends nothing.
 */
export async function sweepNotifications(db: Executor, config: Config, now: Date): Promise<void> {
  const s = await getSettings(db, config);
  const due = await db
    .select()
    .from(alert)
    .where(
      and(
        isNull(alert.closedAt),
        isNull(alert.ackedAt),
        eq(alert.severity, "critical"),
        // Never sent at all: the server stopped during the first send. That one is tried again too.
        lte(sql`coalesce(${alert.notifiedAt}, ${alert.openedAt})`, new Date(now.getTime() - RETRY_MS).toISOString()),
      ),
    );
  for (const a of due) {
    if (!mayNotify(s, a.test)) continue;
    const interval = repeatMsFor(a);
    if ((a.notifiedAt && now.getTime() - a.notifiedAt.getTime() < interval) || (await quietedByCritical(db, a)))
      continue;
    const ok = await send(db, config, a);
    await db
      .update(alert)
      .set(ok ? { notifiedAt: now, urgentSent: true } : { notifiedAt: new Date(now.getTime() - interval + RETRY_MS) })
      .where(eq(alert.id, a.id));
  }
  if (quietNow(s, now)) return;

  // Seen in the night ("Got it"): nothing to send in the morning.
  await db
    .update(alert)
    .set({ heldAt: null })
    .where(and(isNotNull(alert.heldAt), isNotNull(alert.ackedAt)));
  const held = await db
    .select()
    .from(alert)
    .where(
      and(
        isNotNull(alert.heldAt),
        lte(alert.heldAt, new Date(now.getTime() - RETRY_MS)),
        isNull(alert.closedAt),
        isNull(alert.ackedAt),
      ),
    );
  for (const a of held) {
    if (heldByAway(s, a, now)) continue;
    const ok = !mayNotify(s, a.test) || (await send(db, config, a));
    const retry = !ok && (await mayRetryHeld(db, a.id, now));
    if (!retry) await db.delete(notifyLog).where(eq(notifyLog.key, heldKey(a.id)));
    await db
      .update(alert)
      .set(retry ? { heldAt: now } : { notifiedAt: now, heldAt: null })
      .where(eq(alert.id, a.id));
  }

  // Reading tasks opened for a later day (a pot trigger's rest days) go once on that day, or at the first moment
  // after quiet hours the day after when they covered all of it (or nothing ran); the open said nothing. Older ones
  // stay quiet: a days-old reminder is stale, and one that may not notify (a test system) isn't asked every minute.
  const today = todayIn(s.timezone, now);
  const deferred = await db
    .select({ id: task.id })
    .from(task)
    .where(
      and(
        eq(task.source, "reading"),
        eq(task.scopeType, "system"),
        eq(task.state, "open"),
        lte(task.due, today),
        gte(task.due, addDays(today, -1)),
        sql`${task.due} > (${task.createdAt} AT TIME ZONE ${s.timezone})::date`,
        sql`NOT EXISTS (SELECT 1 FROM notify_log n WHERE n.key = 'sensor-task:' || ${task.id}::text)`,
      ),
    );
  for (const d of deferred) await notifySensorTask(db, config, d.id, now);

  const tasks = await db
    .select()
    .from(notifyLog)
    .where(and(like(notifyLog.key, "sensor-task:%"), eq(notifyLog.state, "held")));
  for (const log of tasks) {
    const id = log.key.slice("sensor-task:".length);
    const [t] = await db.select().from(task).where(eq(task.id, id));
    const fresh =
      t && t.state === "open" && now.getTime() - t.createdAt.getTime() < TASK_FRESH_MS && !pausedByAway(s, t, now);
    const m = fresh ? await taskMessage(db, config, t) : null;
    const r = m ? await dispatch(db, config, m, saidBy(t!)) : null;
    await db
      .update(notifyLog)
      .set({ state: r ? (sentOk(r) ? "sent" : "failed") : "empty", attempts: 1, updatedAt: now, detail: r ?? {} })
      .where(eq(notifyLog.key, log.key));
  }
}
