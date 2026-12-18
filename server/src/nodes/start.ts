import { clockNow } from "../clock.js";
import type { Config } from "../config.js";
import type { Db } from "../db/client.js";
import type { EventBus } from "../events/bus.js";
import type { IngestLog } from "../ingest/bad.js";
import { type Ingest, startIngest } from "../ingest/client.js";
import { instanceId, timezoneFor } from "../settings/service.js";
import { syncConfigs } from "./config.js";
import { type NodesRuntime, startNodesRuntime } from "./runtime.js";

/** This Rhizel's own MQTT client id: two instances sharing a broker would otherwise keep pushing each other off. */
export const serverClientId = (instance: string) => `rhizel-server-${instance.slice(0, 8)}`;

export type NodesUp = { runtime: NodesRuntime; ingest: Ingest; stop(): Promise<void> };

/**
 * Connects to the broker, takes in node messages and sends every node its config, now and after each reconnect
 * (what changed while the broker was away). Throws with nothing left running when a step fails.
 */
export async function startNodes(deps: {
  db: Db;
  config: Config;
  log: IngestLog & { info?(obj: object, msg: string): void };
  bus?: EventBus;
  /** Resolves once the rules engine has handled what it was given (the wake reply waits for it). */
  settle?: () => Promise<void>;
}): Promise<NodesUp> {
  const { db, config, log, bus } = deps;
  let rt: NodesRuntime;
  try {
    rt = await startNodesRuntime(config.mqtt!, serverClientId(await instanceId(db)), (err) =>
      log.warn({ err: String(err) }, "MQTT connection"),
    );
  } catch (err) {
    // Never connected: there's no client to say so, and broker_down must still open after 5 minutes.
    bus?.emit({ type: "broker", up: false, at: clockNow() });
    throw err;
  }
  try {
    const ingest = await startIngest(db, rt, log, bus, { config, settle: deps.settle ?? (async () => {}) });
    bus?.emit({ type: "broker", up: true, at: clockNow() });
    const sync = () =>
      timezoneFor(db, config)
        .then((tz) => syncConfigs(db, rt, tz))
        .catch((err) => log.warn({ err: String(err) }, "sending node configs failed"));
    await sync();
    rt.client.on("connect", () => void sync());
    return {
      runtime: rt,
      ingest,
      async stop() {
        await ingest.stop().catch(() => {});
        await rt.close().catch(() => {});
      },
    };
  } catch (err) {
    await rt.close().catch(() => {});
    throw err;
  }
}
