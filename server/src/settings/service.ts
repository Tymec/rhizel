import { randomUUID } from "node:crypto";
import {
  AWAY_MAX_DAYS,
  addDays,
  type Extras,
  isAway,
  SETTINGS_DEFAULTS,
  type Settings,
  type SettingsPatch,
  SettingsSchema,
  todayIn,
} from "@rhizel/shared";
import { eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { changes, record } from "../activity/record.js";
import { clockNow } from "../clock.js";
import type { Config } from "../config.js";
import type { Executor } from "../db/client.js";
import { accessKey, node, setting } from "../db/schema.js";
import { ConflictError, invalid } from "../errors.js";

/** The Settings timezone wins over the server's TZ, which is only the default (design §7). */
export async function timezoneFor(db: Executor, config: Pick<Config, "timezone">): Promise<string> {
  const [row] = await db.select().from(setting).where(eq(setting.key, "timezone"));
  const parsed = SettingsSchema.shape.timezone.safeParse(row?.value);
  return parsed.success ? parsed.data : config.timezone;
}

/** Today ("YYYY-MM-DD") in the user's timezone. */
export async function todayFor(db: Executor, config: Config, now = clockNow()): Promise<string> {
  return todayIn(await timezoneFor(db, config), now);
}

const PREFS = [
  "digest_time",
  "quiet_hours",
  "escalate_after_days",
  "release_check",
  "backup_time",
  "backup_keep",
  "developer_mode",
  "notify_test_systems",
  "currency",
  "extras",
  "light_display",
  "suggest_dry_levels",
  "camera_storage_mb",
  "camera_storage_full",
  "away",
] as const;

/** The Settings values; a missing or invalid stored value falls back to its default. */
export async function getSettings(db: Executor, config: Config): Promise<Settings> {
  const rows = await db
    .select()
    .from(setting)
    .where(inArray(setting.key, [...PREFS]));
  const out: Settings = { timezone: await timezoneFor(db, config), ...SETTINGS_DEFAULTS };
  for (const key of PREFS) {
    const row = rows.find((r) => r.key === key);
    const parsed = SettingsSchema.shape[key].safeParse(row?.value);
    if (row && parsed.success) (out as Record<string, unknown>)[key] = parsed.data;
  }
  // A switch can't hide what is in use: a node found by discovery or a working key shows its extra as on.
  if (!out.extras.nodes && (await anyNode(db))) out.extras = { ...out.extras, nodes: true };
  if (!out.extras.assistants && (await anyKey(db))) out.extras = { ...out.extras, assistants: true };
  return out;
}

async function anyNode(db: Executor): Promise<boolean> {
  const [r] = await db.select({ id: node.id }).from(node).where(ne(node.status, "removed")).limit(1);
  return !!r;
}

async function anyKey(db: Executor): Promise<boolean> {
  const [r] = await db.select({ id: accessKey.id }).from(accessKey).where(isNull(accessKey.revokedAt)).limit(1);
  return !!r;
}

/** Away mode on through `until`; while already away this moves the end and keeps the start. */
export async function setAway(db: Executor, config: Config, until: string): Promise<Settings> {
  const s = await getSettings(db, config);
  const today = todayIn(s.timezone, clockNow());
  if (until < today) throw invalid("Pick today or a later day");
  if (until > addDays(today, AWAY_MAX_DAYS)) throw invalid("Pick a day within a year");
  const from = isAway(s.away, today) ? s.away!.from : today;
  return patchSettings(db, config, { away: { from, until } });
}

/** "I'm back": the last away day becomes yesterday. Does nothing when not away. */
export async function endAway(db: Executor, config: Config): Promise<Settings> {
  const s = await getSettings(db, config);
  const today = todayIn(s.timezone, clockNow());
  if (!isAway(s.away, today)) return s;
  return patchSettings(db, config, { away: { from: s.away!.from, until: addDays(today, -1) } });
}

export async function patchSettings(
  db: Executor,
  config: Config,
  patch: SettingsPatch & { away?: Settings["away"] },
): Promise<Settings> {
  const before = await getSettings(db, config);
  const { extras: extrasPatch, ...rest } = patch;
  const values: Record<string, unknown> = { ...rest };
  if (extrasPatch) {
    if (extrasPatch.nodes === false && (await anyNode(db)))
      throw new ConflictError("Remove your sensor nodes first: Sensor nodes stays on while you have any.");
    if (extrasPatch.assistants === false && (await anyKey(db)))
      throw new ConflictError("Revoke the assistant keys first: Assistants stays on while a key works.");
    // Two patches of different switches at once must both land: one at a time past this point.
    await db.execute(sql`SELECT pg_advisory_xact_lock(hashtext('settings:extras'))`);
    // Merge over what is stored (not over the "effective" value), so one switch is one change.
    const [row] = await db.select().from(setting).where(eq(setting.key, "extras"));
    const stored = SettingsSchema.shape.extras.safeParse(row?.value);
    const base: Extras = stored.success ? stored.data : { ...SETTINGS_DEFAULTS.extras };
    const defined = Object.fromEntries(Object.entries(extrasPatch).filter(([, v]) => v !== undefined));
    values.extras = { ...base, ...defined };
  }
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined) continue;
    // null is stored as JSON null (the column itself is not null).
    const v = value === null ? sql`'null'::jsonb` : value;
    await db
      .insert(setting)
      .values({ key, value: v })
      .onConflictDoUpdate({ target: setting.key, set: { value: v } });
  }
  const after = await getSettings(db, config);
  const diff =
    changes({ ...before, extras: undefined }, { ...after, extras: undefined }, Object.keys(after) as never[]) ?? {};
  // The switches are recorded one by one ("extras.costs"), so the entry can say which one moved.
  for (const k of Object.keys(after.extras) as (keyof Extras)[])
    if (before.extras[k] !== after.extras[k]) diff[`extras.${k}`] = [before.extras[k], after.extras[k]];
  if (Object.keys(diff).length) await record(db, { action: "settings.update", data: { changes: diff } });
  return after;
}

/**
 * This Rhizel's own id, made once (never exported or backed up). Marks the broker logins of its simulated nodes, so
 * two instances sharing a broker (a dev stack and the real one) never clean up each other's.
 */
export async function instanceId(db: Executor): Promise<string> {
  await db.insert(setting).values({ key: "instance_id", value: randomUUID() }).onConflictDoNothing();
  const [row] = await db.select().from(setting).where(eq(setting.key, "instance_id"));
  return String(row!.value);
}
