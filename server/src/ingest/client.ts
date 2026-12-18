import { clockNow } from "../clock.js";
import type { Config } from "../config.js";
import type { Db } from "../db/client.js";
import type { EventBus } from "../events/bus.js";
import type { NodesRuntime } from "../nodes/runtime.js";
import { WakeReply } from "../nodes/wakeReply.js";
import type { IngestLog } from "./bad.js";
import { handleMessage } from "./handle.js";
import { SampleWriter } from "./writer.js";

export type Ingest = { status(): "connected" | "down"; stop(): Promise<void> };

/**
 * Subscribes `rhizel/#` on the server's connection. Messages of one node are handled in order (meta before its
 * readings); different nodes in parallel. A handler that fails is logged, never fatal.
 */
/**
 * One queue per node: its messages are handled in order, different nodes in parallel. A node publishing faster
 * than the database keeps up (a firmware bug) can't grow memory without bound: past `max` waiting, new messages are
 * dropped and counted.
 */
export class NodeQueues {
  private chains = new Map<string, { tail: Promise<void>; size: number }>();
  constructor(
    private readonly max: number,
    private readonly onDrop: (key: string) => void,
  ) {}

  push(key: string, fn: () => Promise<void>): void {
    const q = this.chains.get(key) ?? { tail: Promise.resolve(), size: 0 };
    if (q.size >= this.max) {
      this.onDrop(key);
      return;
    }
    q.size++;
    q.tail = q.tail.then(fn, fn).finally(() => {
      q.size--;
      if (q.size === 0 && this.chains.get(key) === q) this.chains.delete(key);
    });
    this.chains.set(key, q);
  }

  size(key: string): number {
    return this.chains.get(key)?.size ?? 0;
  }

  async idle(): Promise<void> {
    await Promise.allSettled([...this.chains.values()].map((q) => q.tail));
  }
}

const QUEUE_MAX = 1000;

/** Stored values, connection changes and the broker going up or down go on `bus` (M5a). */
export async function startIngest(
  db: Db,
  rt: NodesRuntime,
  log: IngestLog,
  bus?: EventBus,
  wakeDeps?: { config: Config; settle: () => Promise<void> },
): Promise<Ingest> {
  const writer = new SampleWriter(db, {
    onError: (err) => log.warn({ err: String(err) }, "writing node values failed"),
    onWritten: (rows) => {
      for (const row of rows) bus?.emit({ type: "sample", row });
    },
  });
  // Every battery wake gets its attention state back, after this node's samples and the engine (contract change 3).
  const wake = wakeDeps ? new WakeReply({ db, writer, log, runtime: () => rt, ...wakeDeps }) : undefined;
  const droppedAt = new Map<string, number>();
  const queues = new NodeQueues(QUEUE_MAX, (key) => {
    const last = droppedAt.get(key) ?? 0;
    if (Date.now() - last >= 60_000) {
      droppedAt.set(key, Date.now());
      log.warn({ node: key }, "node sends faster than it can be stored; dropping messages");
    }
  });
  const onMessage = (topic: string, payload: Buffer, packet: { retain?: boolean }) => {
    if (!topic.startsWith("rhizel/")) return;
    queues.push(topic.split("/")[1] ?? "", () =>
      handleMessage(
        { db, writer, bus, rpc: rt.rpc, now: clockNow, log, wake },
        topic,
        payload,
        Boolean(packet.retain),
      ).catch((err) => log.warn({ err: String(err), topic }, "handling an MQTT message failed")),
    );
  };
  rt.client.on("message", onMessage);
  const onConnect = () => bus?.emit({ type: "broker", up: true, at: clockNow() });
  const onClose = () => bus?.emit({ type: "broker", up: false, at: clockNow() });
  rt.client.on("connect", onConnect);
  rt.client.on("close", onClose);
  await rt.client.subscribeAsync("rhizel/#", { qos: 1 });
  return {
    status: () => (rt.client.connected ? "connected" : "down"),
    async stop() {
      rt.client.off("message", onMessage);
      rt.client.off("connect", onConnect);
      rt.client.off("close", onClose);
      if (rt.client.connected) await rt.client.unsubscribeAsync("rhizel/#").catch(() => {});
      await queues.idle();
      wake?.stop();
      await wake?.idle();
      await writer.close();
    },
  };
}
