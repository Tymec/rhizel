import type { Db } from "../db/client.js";
import type { NodesRuntime } from "../nodes/runtime.js";
import type { IngestLog } from "./bad.js";
import { handleMessage } from "./handle.js";
import { SampleWriter } from "./writer.js";

export type Ingest = { status(): "connected" | "down"; stop(): Promise<void> };

/**
 * Subscribes `rhizel/#` on the server's connection. Messages of one node are handled in order (meta before its
 * readings); different nodes in parallel. A handler that fails is logged, never fatal.
 */
export async function startIngest(db: Db, rt: NodesRuntime, log: IngestLog): Promise<Ingest> {
  const writer = new SampleWriter(db, {
    onError: (err) => log.warn({ err: String(err) }, "writing node values failed"),
  });
  const chains = new Map<string, Promise<void>>();
  const onMessage = (topic: string, payload: Buffer, packet: { retain?: boolean }) => {
    if (!topic.startsWith("rhizel/")) return;
    const key = topic.split("/")[1] ?? "";
    const next = (chains.get(key) ?? Promise.resolve())
      .then(() => handleMessage({ db, writer, now: () => new Date(), log }, topic, payload, Boolean(packet.retain)))
      .catch((err) => log.warn({ err: String(err), topic }, "handling an MQTT message failed"));
    chains.set(key, next);
    void next.finally(() => {
      if (chains.get(key) === next) chains.delete(key);
    });
  };
  rt.client.on("message", onMessage);
  await rt.client.subscribeAsync("rhizel/#", { qos: 1 });
  return {
    status: () => (rt.client.connected ? "connected" : "down"),
    async stop() {
      rt.client.off("message", onMessage);
      if (rt.client.connected) await rt.client.unsubscribeAsync("rhizel/#").catch(() => {});
      await Promise.allSettled(chains.values());
      await writer.close();
    },
  };
}
