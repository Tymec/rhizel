import type { Channel, ChannelStatus, DiscordInput, GotifyInput, HealthchecksInput, Message } from "@hydrocore/shared";
import { eq, like } from "drizzle-orm";
import { setting } from "../db/schema.js";
import { HttpError } from "../errors.js";
import type { Executor } from "../places/service.js";

/** A send that failed; 502 send_failed with a plain message ("Gotify answered 401"). */
export class SendError extends HttpError {
  constructor(message: string) {
    super(502, "send_failed", message);
  }
}

const NAMES: Record<Channel | "push", string> = { gotify: "Gotify", discord: "Discord", healthchecks: "healthchecks.io", push: "The push service" };
const TIMEOUT_MS = 10_000;

/** fetch with the 10 s timeout; any non-2xx answer, timeout or network error becomes a SendError. */
export async function send(name: string, url: string, init: RequestInit = {}): Promise<void> {
  let res: Response;
  try {
    res = await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (err) {
    const timeout = err instanceof DOMException && err.name === "TimeoutError";
    throw new SendError(timeout ? `${name} didn't answer in 10 s` : `Couldn't reach ${name}`);
  }
  await res.body?.cancel();
  if (!res.ok) throw new SendError(`${name} answered ${res.status}`);
}

const json = (body: unknown): RequestInit => ({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const trim = (u: string) => u.replace(/\/+$/, "");

export async function sendGotify(cfg: { url: string; token: string }, m: Message): Promise<void> {
  const init = json({ title: m.title, message: m.body, priority: m.level === "warning" ? 8 : 5, extras: { "client::notification": { click: { url: m.url } } } });
  await send(NAMES.gotify, `${trim(cfg.url)}/message`, { ...init, headers: { ...(init.headers as Record<string, string>), "x-gotify-key": cfg.token } });
}

export async function sendDiscord(cfg: { webhook_url: string }, m: Message): Promise<void> {
  await send(NAMES.discord, cfg.webhook_url, json({ content: `**${m.title}**\n${m.body}\n${m.url}`.slice(0, 2000) }));
}

export async function pingHealthchecks(cfg: { ping_url: string }, fail = false): Promise<void> {
  await send(NAMES.healthchecks, fail ? `${trim(cfg.ping_url)}/fail` : cfg.ping_url);
}

// ------------------------------------------------------------------------------------- settings

export const NO_STATUS: ChannelStatus = { ok_at: null, error: null, error_at: null };
type Row<T> = T & { enabled: boolean; status: ChannelStatus };
/** The channel setting rows, secrets included (server only). */
export type ChannelRows = {
  gotify?: Row<{ url: string; token: string }>;
  discord?: Row<{ webhook_url: string }>;
  healthchecks?: Row<{ ping_url: string }>;
};

const keyOf = (c: Channel) => `channel.${c}`;

export async function readChannels(db: Executor): Promise<ChannelRows> {
  const rows = await db.select().from(setting).where(like(setting.key, "channel.%"));
  return Object.fromEntries(rows.map((r) => [r.key.slice("channel.".length), r.value])) as ChannelRows;
}

async function write(db: Executor, c: Channel, value: unknown): Promise<void> {
  await db.insert(setting).values({ key: keyOf(c), value }).onConflictDoUpdate({ target: setting.key, set: { value } });
}

const missing = (what: string) => new HttpError(400, "invalid_input", `Add the ${what} first`);

/** Saves a channel; a secret left out keeps the stored one; a changed address or secret needs a new good send. */
export async function saveChannel(db: Executor, c: Channel, input: GotifyInput | DiscordInput | HealthchecksInput): Promise<void> {
  const old = (await readChannels(db))[c] as Record<string, unknown> | undefined;
  const merged: Record<string, unknown> = { ...old, ...Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined)) };
  const secret = { gotify: "token", discord: "webhook_url", healthchecks: "ping_url" }[c];
  if (merged.enabled && !merged[secret]) throw missing({ gotify: "token", discord: "webhook URL", healthchecks: "ping URL" }[c]);
  const changed = (["url", secret] as const).some((k) => old?.[k] !== merged[k]);
  merged.status = changed ? { ...NO_STATUS, ...(old?.status as ChannelStatus | undefined), ok_at: null } : (old?.status ?? NO_STATUS);
  await write(db, c, merged);
}

export async function setStatus(db: Executor, c: Channel, result: { ok: true } | { ok: false; error: string }): Promise<void> {
  const [row] = await db.select().from(setting).where(eq(setting.key, keyOf(c)));
  if (!row) return;
  const value = row.value as Record<string, unknown>;
  const old = (value.status as ChannelStatus | undefined) ?? NO_STATUS;
  const now = new Date().toISOString();
  const status: ChannelStatus = result.ok ? { ok_at: now, error: null, error_at: null } : { ...old, error: result.error, error_at: now };
  await write(db, c, { ...value, status });
}

/** Sends one message on one channel (configured, enabled or not) and records the result. */
export async function sendOn(db: Executor, c: "gotify" | "discord", rows: ChannelRows, m: Message): Promise<void> {
  try {
    if (c === "gotify") {
      if (!rows.gotify?.token) throw missing("token");
      await sendGotify(rows.gotify, m);
    } else {
      if (!rows.discord?.webhook_url) throw missing("webhook URL");
      await sendDiscord(rows.discord, m);
    }
  } catch (err) {
    if (err instanceof SendError) await setStatus(db, c, { ok: false, error: err.message });
    throw err;
  }
  await setStatus(db, c, { ok: true });
}

export async function pingOn(db: Executor, rows: ChannelRows, fail = false): Promise<void> {
  if (!rows.healthchecks?.ping_url) throw missing("ping URL");
  try {
    await pingHealthchecks(rows.healthchecks, fail);
  } catch (err) {
    if (err instanceof SendError) await setStatus(db, "healthchecks", { ok: false, error: err.message });
    throw err;
  }
  await setStatus(db, "healthchecks", { ok: true });
}

const hostOf = (u?: string) => (u && URL.canParse(u) ? new URL(u).host : null);

export function channelViews(rows: ChannelRows) {
  return {
    gotify: { enabled: rows.gotify?.enabled ?? false, host: hostOf(rows.gotify?.url), token_set: !!rows.gotify?.token, status: rows.gotify?.status ?? NO_STATUS },
    discord: { enabled: rows.discord?.enabled ?? false, webhook_set: !!rows.discord?.webhook_url, status: rows.discord?.status ?? NO_STATUS },
    healthchecks: { enabled: rows.healthchecks?.enabled ?? false, host: hostOf(rows.healthchecks?.ping_url), status: rows.healthchecks?.status ?? NO_STATUS },
  };
}
