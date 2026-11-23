import type { FastifyBaseLogger } from "fastify";
import type { Config } from "../config.js";
import type { Db } from "../db/client.js";
import { pingOn, readChannels } from "./channels.js";
import { runDigest } from "./digest.js";

const PING_EVERY_TICKS = 5;

/** One tick a minute: the digest, and every 5th tick (the first included) the healthchecks.io ping. Returns stop. */
export function startScheduler(deps: { db: Db; config: Config; log: FastifyBaseLogger }, everyMs = 60_000): () => void {
  let n = 0;
  let running = false;
  const tick = async () => {
    if (running) return; // a slow tick skips the next one
    running = true;
    try {
      if (n++ % PING_EVERY_TICKS === 0) {
        const channels = await readChannels(deps.db);
        if (channels.healthchecks?.enabled) await pingOn(deps.db, channels).catch((err: Error) => deps.log.warn({ err }, "healthchecks ping failed"));
      }
      const r = await runDigest(deps.db, deps.config, new Date());
      if (r === "sent" || r === "failed") deps.log.info({ digest: r }, "daily digest");
    } catch (err) {
      deps.log.error({ err }, "notify tick failed");
    } finally {
      running = false;
    }
  };
  void tick();
  const timer = setInterval(() => void tick(), everyMs);
  return () => clearInterval(timer);
}
