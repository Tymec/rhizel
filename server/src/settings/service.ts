import { randomUUID } from "node:crypto";
import { SETTINGS_DEFAULTS, type Settings, SettingsSchema, todayIn } from "@rhizel/shared";
import { eq, inArray, sql } from "drizzle-orm";
import { changes, record } from "../activity/record.js";
import type { Config } from "../config.js";
import type { Executor } from "../db/client.js";
import { setting } from "../db/schema.js";

/** The Settings timezone wins over the server's TZ, which is only the default (design §7). */
export async function timezoneFor(db: Executor, config: Pick<Config, "timezone">): Promise<string> {
  const [row] = await db.select().from(setting).where(eq(setting.key, "timezone"));
  const parsed = SettingsSchema.shape.timezone.safeParse(row?.value);
  return parsed.success ? parsed.data : config.timezone;
}

/** Today ("YYYY-MM-DD") in the user's timezone. */
export async function todayFor(db: Executor, config: Config, now = new Date()): Promise<string> {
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
  return out;
}

export async function patchSettings(db: Executor, config: Config, patch: Partial<Settings>): Promise<Settings> {
  const before = await getSettings(db, config);
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    // null is stored as JSON null (the column itself is not null).
    const v = value === null ? sql`'null'::jsonb` : value;
    await db
      .insert(setting)
      .values({ key, value: v })
      .onConflictDoUpdate({ target: setting.key, set: { value: v } });
  }
  const after = await getSettings(db, config);
  const diff = changes(before, after, Object.keys(after) as (keyof Settings)[]);
  if (diff) await record(db, { action: "settings.update", data: { changes: diff } });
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
