import type { LatestRelease } from "@rhizel/shared";
import type { Config } from "../config.js";
import type { Executor } from "../db/client.js";
import { getSettings } from "../settings/service.js";
import { LATEST_KEY, readLatest, write } from "./service.js";

const DAY_MS = 24 * 3_600_000;
const TAG = /^v(\d+\.\d+\.\d+)$/;

export type ReleaseCheckResult = "skipped" | "stored" | "failed";

/**
 * The optional check for a newer release (design: versioning §Release check): when switched on, at most once a day
 * one unauthenticated GET for the repo's latest GitHub release. A failure (private repo, offline, rate limit, a tag
 * that isn't a version) keeps what was stored and waits a day too, so a private repo isn't asked every minute.
 * The scheduler holds one checker; the last try lives in it (a restart may try once more).
 */
export function createReleaseChecker(fetchImpl: typeof fetch = fetch) {
  let lastTry: number | null = null;
  return async (db: Executor, config: Config, now: Date): Promise<ReleaseCheckResult> => {
    if (!(await getSettings(db, config)).release_check) return "skipped";
    if (lastTry !== null && now.getTime() - lastTry < DAY_MS) return "skipped";
    const latest = await readLatest(db);
    if (latest && now.getTime() - Date.parse(latest.checked_at) < DAY_MS) return "skipped";

    lastTry = now.getTime();
    try {
      const res = await fetchImpl(`https://api.github.com/repos/${config.releaseRepo}/releases/latest`, {
        headers: { accept: "application/vnd.github+json" },
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) return "failed";
      const body = (await res.json()) as { tag_name?: unknown; html_url?: unknown };
      const m = typeof body?.tag_name === "string" ? TAG.exec(body.tag_name) : null;
      if (!m || typeof body.html_url !== "string") return "failed";
      const value: LatestRelease = { version: m[1]!, url: body.html_url, checked_at: now.toISOString() };
      await write(db, LATEST_KEY, value);
      return "stored";
    } catch {
      return "failed";
    }
  };
}
