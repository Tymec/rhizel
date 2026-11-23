import { digestMessage, digestTimeFor, inQuietHours, localClock } from "@hydrocore/shared";
import { eq, sql } from "drizzle-orm";
import { listTasks } from "../care/tasks.js";
import type { Config } from "../config.js";
import type { Db } from "../db/client.js";
import { notifyLog, pushDevice } from "../db/schema.js";
import { getSettings } from "../settings/service.js";
import { pingOn, readChannels } from "./channels.js";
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

  const channels = await readChannels(db);
  const devices = await db.select({ id: pushDevice.id }).from(pushDevice).limit(1);
  if (!channels.gotify?.enabled && !channels.discord?.enabled && !devices.length) return "off";

  const key = `digest:${date}`;
  return db.transaction(async (tx) => {
    const [lock] = await tx.execute<{ locked: boolean }>(sql`select pg_try_advisory_xact_lock(hashtext(${key})) as locked`);
    if (!lock?.locked) return "done_today";
    const [log] = await tx.select().from(notifyLog).where(eq(notifyLog.key, key));
    if (log && (log.state !== "failed" || now.getTime() - log.updatedAt.getTime() < RETRY_MS)) return "done_today";

    const tasks = await listTasks(tx, config, { days: 0, now });
    const m = digestMessage(tasks, { baseUrl: config.publicBaseUrl, escalateAfter: s.escalate_after_days, today: date });
    const write = (state: "sent" | "empty" | "failed", detail: object) =>
      tx
        .insert(notifyLog)
        .values({ key, state, attempts: m ? 1 : 0, updatedAt: now, detail })
        .onConflictDoUpdate({ target: notifyLog.key, set: { state, attempts: sql`${notifyLog.attempts} + 1`, updatedAt: now, detail } });
    if (!m) {
      await write("empty", {});
      return "empty";
    }
    const result = await dispatch(tx, config, m);
    const sent = Object.values(result).includes("ok");
    await write(sent ? "sent" : "failed", result);
    // healthchecks.io hears about the first failed attempt of the day (its own integrations alert).
    if (!sent && !log && channels.healthchecks?.enabled) await pingOn(tx, channels, true).catch(() => {});
    return sent ? "sent" : "failed";
  });
}
