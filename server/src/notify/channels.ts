import {
  type AppriseTargetInput,
  type AppriseTargetPatch,
  type ChannelStatus,
  HEARTBEAT_DEFAULTS,
  type HeartbeatInput,
  type HeartbeatView,
  type Message,
  type TargetView,
  type Topics,
} from "@rhizel/shared";
import { and, eq, sql } from "drizzle-orm";
import { changes, record } from "../activity/record.js";
import { clockNow } from "../clock.js";
import type { Config } from "../config.js";
import type { Executor } from "../db/client.js";
import { notifyTarget, setting } from "../db/schema.js";
import { HttpError, NotFoundError } from "../errors.js";

/** Notification links are secrets: the activity log shows only that one changed. */
const HIDDEN = "(hidden)";
const HIDDEN_NEW = "(new link, hidden)";

/** A send that failed; 502 send_failed with a plain message ("Apprise answered 424"). */
export class SendError extends HttpError {
  constructor(message: string) {
    super(502, "send_failed", message);
  }
}

const TIMEOUT_MS = 10_000;

/** fetch with the 10 s timeout; any non-2xx answer, timeout or network error becomes a SendError. */
async function send(name: string, url: string, init: RequestInit = {}, timeoutMs = TIMEOUT_MS): Promise<void> {
  let res: Response;
  try {
    res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  } catch (err) {
    const timeout = err instanceof DOMException && err.name === "TimeoutError";
    throw new SendError(
      timeout ? `${name} didn't answer in ${Math.round(timeoutMs / 1000)} s` : `Couldn't reach ${name}`,
    );
  }
  await res.body?.cancel();
  if (!res.ok) throw new SendError(`${name} answered ${res.status}`);
}

const trim = (u: string) => u.replace(/\/+$/, "");
const NO_STATUS: ChannelStatus = { ok_at: null, error: null, error_at: null };

// ------------------------------------------------------------------------------------- Apprise

/** One message to one Apprise link through apprise-api's stateless endpoint. */
async function sendApprise(appriseUrl: string, url: string, m: Message): Promise<void> {
  await send("Apprise", `${trim(appriseUrl)}/notify/`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      urls: url,
      title: m.title,
      body: `${m.body}\n\n${m.url}`,
      type: m.level === "warning" ? "warning" : "info",
      format: "text",
    }),
  });
}

const needApprise = (config: Config): string => {
  if (!config.appriseUrl) throw new HttpError(400, "invalid_input", "Apprise isn't set up on the server");
  return config.appriseUrl;
};

type TargetRow = typeof notifyTarget.$inferSelect;
const iso = (d: Date | null) => d?.toISOString() ?? null;
export const targetView = (r: TargetRow): TargetView => ({
  id: r.id,
  name: r.name,
  scheme: r.url.split("://")[0]!.toLowerCase(),
  topics: r.topics as Topics,
  enabled: r.enabled,
  status: { ok_at: iso(r.okAt), error: r.error, error_at: iso(r.errorAt) },
});

export const listTargets = (db: Executor) => db.select().from(notifyTarget).orderBy(notifyTarget.createdAt);

export async function createTarget(db: Executor, config: Config, input: AppriseTargetInput): Promise<TargetView> {
  needApprise(config);
  const [row] = await db.insert(notifyTarget).values(input).returning();
  await record(db, {
    action: "notify_target.create",
    target: { type: "notify_target", id: row!.id, label: row!.name },
    data: { topics: row!.topics, enabled: row!.enabled },
  });
  return targetView(row!);
}

/** A link left out keeps the stored one; a new link needs a new good send. */
export async function patchTarget(db: Executor, id: string, patch: AppriseTargetPatch): Promise<TargetView> {
  const [old] = await db.select().from(notifyTarget).where(eq(notifyTarget.id, id));
  if (!old) throw new NotFoundError("No such service");
  const set = {
    ...(patch.name !== undefined && { name: patch.name }),
    ...(patch.url !== undefined && { url: patch.url }),
    ...(patch.topics !== undefined && { topics: patch.topics }),
    ...(patch.enabled !== undefined && { enabled: patch.enabled }),
  };
  if (!Object.keys(set).length) return targetView(old);
  const linkChanged = patch.url !== undefined && patch.url !== old.url;
  const [row] = await db
    .update(notifyTarget)
    .set({ ...set, ...(linkChanged && { okAt: null }) })
    .where(eq(notifyTarget.id, id))
    .returning();
  const diff = changes({ ...old, url: HIDDEN }, { ...row!, url: linkChanged ? HIDDEN_NEW : HIDDEN }, [
    "name",
    "topics",
    "enabled",
    "url",
  ]);
  if (diff)
    await record(db, {
      action: "notify_target.update",
      target: { type: "notify_target", id, label: row!.name },
      data: { changes: diff },
    });
  return targetView(row!);
}

export async function deleteTarget(db: Executor, id: string): Promise<void> {
  const rows = await db.delete(notifyTarget).where(eq(notifyTarget.id, id)).returning();
  if (!rows.length) throw new NotFoundError("No such service");
  await record(db, { action: "notify_target.delete", target: { type: "notify_target", id, label: rows[0]!.name } });
}

/** Sends to one target and records the result as its status; throws SendError on failure. */
export async function sendToTarget(db: Executor, config: Config, t: TargetRow, m: Message): Promise<void> {
  try {
    await sendApprise(needApprise(config), t.url, m);
  } catch (err) {
    if (err instanceof SendError)
      await db.update(notifyTarget).set({ error: err.message, errorAt: clockNow() }).where(eq(notifyTarget.id, t.id));
    throw err;
  }
  await db.update(notifyTarget).set({ okAt: clockNow(), error: null, errorAt: null }).where(eq(notifyTarget.id, t.id));
}

export async function testTarget(db: Executor, config: Config, id: string, m: Message): Promise<void> {
  const [t] = await db.select().from(notifyTarget).where(eq(notifyTarget.id, id));
  if (!t) throw new NotFoundError("No such service");
  await sendToTarget(db, config, t, m);
}

// ------------------------------------------------------------------------------------ heartbeat

type HeartbeatRow = {
  enabled: boolean;
  url?: string;
  fail_url?: string | null;
  every_min: number;
  timeout_s: number;
  retries: number;
  retry_delay_s: number;
  status: ChannelStatus;
};
const HEARTBEAT_DEFAULT: HeartbeatRow = { enabled: false, ...HEARTBEAT_DEFAULTS, status: NO_STATUS };

export async function readHeartbeat(db: Executor): Promise<HeartbeatRow> {
  const [row] = await db.select().from(setting).where(eq(setting.key, "heartbeat"));
  return { ...HEARTBEAT_DEFAULT, ...(row?.value as Partial<HeartbeatRow> | undefined) };
}

async function writeHeartbeat(db: Executor, value: HeartbeatRow): Promise<void> {
  await db
    .insert(setting)
    .values({ key: "heartbeat", value })
    .onConflictDoUpdate({ target: setting.key, set: { value } });
}

const hostOf = (u?: string) => (u && URL.canParse(u) ? new URL(u).host : null);
export const heartbeatView = (h: HeartbeatRow): HeartbeatView => ({
  enabled: h.enabled,
  host: hostOf(h.url),
  fail_set: !!h.fail_url,
  every_min: h.every_min,
  timeout_s: h.timeout_s,
  retries: h.retries,
  retry_delay_s: h.retry_delay_s,
  status: h.status,
});

/** Links left out keep the stored ones; fail_url null removes it. Holds the row so a ping's status write can't be lost. */
export async function saveHeartbeat(db: Executor, input: HeartbeatInput): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.select({ key: setting.key }).from(setting).where(eq(setting.key, "heartbeat")).for("update");
    const old = await readHeartbeat(tx);
    const next: HeartbeatRow = {
      ...old,
      enabled: input.enabled,
      ...(input.url !== undefined && { url: input.url }),
      ...(input.fail_url !== undefined && { fail_url: input.fail_url }),
      ...(input.every_min !== undefined && { every_min: input.every_min }),
      ...(input.timeout_s !== undefined && { timeout_s: input.timeout_s }),
      ...(input.retries !== undefined && { retries: input.retries }),
      ...(input.retry_delay_s !== undefined && { retry_delay_s: input.retry_delay_s }),
    };
    if (next.enabled && !next.url) throw new HttpError(400, "invalid_input", "Add the heartbeat link first");
    if (next.url !== old.url) next.status = NO_STATUS;
    await writeHeartbeat(tx, next);
    // Links are secrets: the log only says whether one was added, changed or cleared.
    const diff = changes(old, next, ["enabled", "every_min", "timeout_s", "retries", "retry_delay_s"]);
    const linkDiff = (a?: string | null, b?: string | null): [string | null, string | null] | null =>
      (a ?? null) === (b ?? null) ? null : [a ? HIDDEN : null, b ? HIDDEN_NEW : null];
    const urlChange = linkDiff(old.url, next.url);
    const failChange = linkDiff(old.fail_url, next.fail_url);
    const all = {
      ...diff,
      ...(urlChange && { url: urlChange }),
      ...(failChange && { fail_url: failChange }),
    };
    if (Object.keys(all).length) await record(tx, { action: "heartbeat.update", data: { changes: all } });
  });
}

/** Records a ping's result in one statement, and only while `url` is still the heartbeat link (a link saved meanwhile starts fresh). */
async function recordPing(db: Executor, url: string, change: Partial<ChannelStatus>): Promise<void> {
  await db
    .update(setting)
    .set({
      value: sql`jsonb_set(${setting.value}, '{status}', coalesce(${setting.value}->'status', '{}'::jsonb) || ${JSON.stringify(change)}::jsonb)`,
    })
    .where(and(eq(setting.key, "heartbeat"), sql`${setting.value}->>'url' = ${url}`));
}

const realSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * GETs the heartbeat link (or its fail link) with its timeout, retrying `retries` times `retry_delay_s` apart,
 * and records the heartbeat link's result as its status. Throws the last failure.
 */
export async function pingHeartbeat(
  db: Executor,
  opts: { fail?: boolean; once?: boolean; sleep?: (ms: number) => Promise<void> } = {},
): Promise<void> {
  const h = await readHeartbeat(db);
  const url = opts.fail ? h.fail_url : h.url;
  if (!url) throw new HttpError(400, "invalid_input", "Add the heartbeat link first");
  const sleep = opts.sleep ?? realSleep;
  let last: unknown;
  // `once`: Ping now in Settings answers right away instead of after the retries.
  const retries = opts.once ? 0 : h.retries;
  for (let attempt = 0; attempt <= retries; attempt++) {
    if (attempt) await sleep(h.retry_delay_s * 1000);
    try {
      await send("The heartbeat link", url, {}, h.timeout_s * 1000);
      if (!opts.fail) await recordPing(db, url, { ok_at: clockNow().toISOString(), error: null, error_at: null });
      return;
    } catch (err) {
      if (!(err instanceof SendError)) throw err;
      last = err;
    }
  }
  // The fail link's own errors aren't the heartbeat's status (it would show as a failed ping).
  if (!opts.fail) await recordPing(db, url, { error: (last as SendError).message, error_at: clockNow().toISOString() });
  throw last;
}
