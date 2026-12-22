import {
  type AlertView,
  alertStaysWhileAway,
  covers,
  digestMessage,
  digestTimeFor,
  inQuietHours,
  isAway,
  localClock,
  staysWhileAway,
  type TaskView,
} from "@rhizel/shared";
import { and, eq, isNull, sql } from "drizzle-orm";
import { listTasks } from "../care/tasks.js";
import type { Config } from "../config.js";
import type { Db, Executor } from "../db/client.js";
import { alert, notifyLog, pushDevice } from "../db/schema.js";
import { type AlertRow, alertView } from "../rules/alerts.js";
import { getSettings } from "../settings/service.js";
import { quietedByCritical } from "./alerts.js";
import { listTargets, pingHeartbeat, readHeartbeat } from "./channels.js";
import { dispatch } from "./dispatch.js";

export type DigestResult = "sent" | "empty" | "failed" | "not_yet" | "done_today" | "off";

const RETRY_MS = 15 * 60_000;

/**
 * The daily digest (04 §4a): once a day at the digest time (or when quiet hours end), never inside quiet hours.
 * A failure on every channel is retried every 15 min until local midnight. Safe to call every minute and from
 * overlapping ticks: an advisory lock per day lets only one send.
 */
export async function runDigest(db: Db, config: Config, now: Date): Promise<DigestResult> {
  const s = await getSettings(db, config);
  if (!s.digest_time) return "off";
  const { date, time } = localClock(now, s.timezone);
  if (time < digestTimeFor(s.digest_time, s.quiet_hours) || inQuietHours(time, s.quiet_hours)) return "not_yet";

  // Nowhere to send a digest → nothing to do (not a failure).
  const targets = config.appriseUrl
    ? (await listTargets(db)).filter((t) => t.enabled && covers(t.topics as string[], "digest"))
    : [];
  const devices = (await db.select({ topics: pushDevice.topics }).from(pushDevice)).filter((d) =>
    covers(d.topics as string[], "digest"),
  );
  if (!targets.length && !devices.length) return "off";

  const key = `digest:${date}`;
  let firstFailure = false;
  const result = await db.transaction(async (tx): Promise<DigestResult> => {
    const [lock] = await tx.execute<{ locked: boolean }>(
      sql`select pg_try_advisory_xact_lock(hashtext(${key})) as locked`,
    );
    if (!lock?.locked) return "done_today";
    const [log] = await tx.select().from(notifyLog).where(eq(notifyLog.key, key));
    if (log && (log.state !== "failed" || now.getTime() - log.updatedAt.getTime() < RETRY_MS)) return "done_today";

    const tasks = await withoutTestSystems(tx, await listTasks(tx, config, { days: 0, now }));
    // Away mode leaves only what is still sent then, tasks and alerts alike.
    const away = isAway(s.away, date);
    const listed = away ? tasks.filter(staysWhileAway) : tasks;
    const alerts = await openAlerts(tx);
    const m = digestMessage(listed, {
      baseUrl: config.publicBaseUrl,
      escalateAfter: s.escalate_after_days,
      today: date,
      alerts: away ? alerts.filter(alertStaysWhileAway) : alerts,
    });
    const write = (state: "sent" | "empty" | "failed", detail: object) =>
      tx
        .insert(notifyLog)
        .values({ key, state, attempts: m ? 1 : 0, updatedAt: now, detail })
        .onConflictDoUpdate({
          target: notifyLog.key,
          set: { state, attempts: sql`${notifyLog.attempts} + 1`, updatedAt: now, detail },
        });
    if (!m) {
      await write("empty", {});
      return "empty";
    }
    const result = await dispatch(tx, config, m);
    const sent = Object.values(result).includes("ok");
    await write(sent ? "sent" : "failed", result);
    firstFailure = !sent && !log;
    return sent ? "sent" : "failed";
  });
  // The heartbeat's fail link hears about the first failed attempt of the day (healthchecks.io and the like alert on it).
  // After the commit and in the background: with its retries it can take minutes, and a network outage is the likely cause.
  if (firstFailure) {
    const hb = await readHeartbeat(db);
    if (hb.enabled && hb.fail_url) void pingHeartbeat(db, { fail: true }).catch(() => {});
  }
  return result;
}

/** Alerts still open that nobody has said "Got it" to, test ones and a low level the critical one covers left out. */
async function openAlerts(db: Executor): Promise<AlertView[]> {
  const rows = await db
    .select()
    .from(alert)
    .where(and(isNull(alert.closedAt), isNull(alert.ackedAt), eq(alert.test, false)));
  const spoken: AlertRow[] = [];
  for (const a of rows) if (!(await quietedByCritical(db, a))) spoken.push(a);
  return Promise.all(spoken.map((a) => alertView(db, a)));
}

/** Test systems (developer mode), and the plants in them, stay out of the digest (design §7). */
export async function withoutTestSystems(db: Executor, tasks: TaskView[]): Promise<TaskView[]> {
  const rows = (await db.execute(sql`
    SELECT s.id AS id FROM system s WHERE s.is_test
    UNION
    SELECT p.plant_id FROM placement p JOIN site st ON st.id = p.site_id
    JOIN system s ON s.id = st.system_id
    WHERE s.is_test AND p.valid_to IS NULL`)) as unknown as { id: string }[];
  if (!rows.length) return tasks;
  const test = new Set(rows.map((r) => r.id));
  return tasks.filter((t) => !((t.scope.type === "system" || t.scope.type === "plant") && test.has(t.scope.id)));
}
