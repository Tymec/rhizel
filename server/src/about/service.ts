import type { AboutView, BuildInfo, LatestRelease } from "@rhizel/shared";
import { eq, ne } from "drizzle-orm";
import type { Config } from "../config.js";
import type { Db, Executor } from "../db/client.js";
import { activity, setting } from "../db/schema.js";
import { getSettings } from "../settings/service.js";

/** Internal settings, not on the Settings page: the last version whose notes the grower closed, the last check. */
export const SEEN_KEY = "seen_version";
export const LATEST_KEY = "latest_release";

async function read<T>(db: Executor, key: string): Promise<T | null> {
  const [row] = await db.select().from(setting).where(eq(setting.key, key));
  return (row?.value as T | undefined) ?? null;
}
export async function write(db: Executor, key: string, value: unknown): Promise<void> {
  await db.insert(setting).values({ key, value }).onConflictDoUpdate({ target: setting.key, set: { value } });
}

export const readLatest = (db: Executor) => read<LatestRelease>(db, LATEST_KEY);

/**
 * At startup: a brand-new install (nothing in the activity log but the startup's own system entries, like the
 * species sync) has already seen the version it starts with, so
 * it never gets a "What's new". An install with history keeps it unset and sees the running release's notes once.
 */
export async function initSeenVersion(db: Db, build: BuildInfo): Promise<void> {
  if (build.version === "dev" || (await read<string>(db, SEEN_KEY)) !== null) return;
  const [any] = await db.select({ id: activity.id }).from(activity).where(ne(activity.actorType, "system")).limit(1);
  if (!any) await write(db, SEEN_KEY, build.version);
}

/** The grower closed "What's new". UI state, not a change, so it isn't in the activity log. */
export async function markSeen(db: Executor, build: BuildInfo): Promise<void> {
  if (build.version !== "dev") await write(db, SEEN_KEY, build.version);
}

export async function getAbout(db: Executor, config: Config): Promise<AboutView> {
  const releaseCheck = (await getSettings(db, config)).release_check;
  return {
    ...config.build,
    seen_version: await read<string>(db, SEEN_KEY),
    // Switched off: what an earlier check found isn't shown (no dot); kept for when it's switched back on.
    latest: releaseCheck ? await readLatest(db) : null,
    release_check: releaseCheck,
  };
}
