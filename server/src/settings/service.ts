import { type Settings, SettingsSchema } from "@hydrocore/shared";
import { eq } from "drizzle-orm";
import type { Config } from "../config.js";
import { setting } from "../db/schema.js";
import type { Executor } from "../places/service.js";
import { todayIn } from "../plants/service.js";

/** The Settings timezone wins over the server's TZ, which is only the default (design §7). */
export async function timezoneFor(db: Executor, config: Config): Promise<string> {
  const [row] = await db.select().from(setting).where(eq(setting.key, "timezone"));
  const parsed = SettingsSchema.shape.timezone.safeParse(row?.value);
  return parsed.success ? parsed.data : config.timezone;
}

/** Today ("YYYY-MM-DD") in the user's timezone. */
export async function todayFor(db: Executor, config: Config, now = new Date()): Promise<string> {
  return todayIn(await timezoneFor(db, config), now);
}

export async function getSettings(db: Executor, config: Config): Promise<Settings> {
  return { timezone: await timezoneFor(db, config) };
}

export async function patchSettings(db: Executor, config: Config, patch: Partial<Settings>): Promise<Settings> {
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    await db.insert(setting).values({ key, value }).onConflictDoUpdate({ target: setting.key, set: { value } });
  }
  return getSettings(db, config);
}
