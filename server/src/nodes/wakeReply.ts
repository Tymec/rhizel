import { randomBytes } from "node:crypto";
import { topic } from "@rhizel/protocol";
import { SETTINGS_DEFAULTS } from "@rhizel/shared";
import { eq } from "drizzle-orm";
import { clockNow } from "../clock.js";
import type { Config } from "../config.js";
import type { Db } from "../db/client.js";
import { node } from "../db/schema.js";
import type { IngestLog } from "../ingest/bad.js";
import type { SampleWriter } from "../ingest/writer.js";
import { getSettings } from "../settings/service.js";
import { computeNodeAttention } from "./light.js";
import type { NodesRuntime } from "./runtime.js";

/** After a wake's last state or event (MG design, contract change 3); the node waits 2 s at most. */
const REPLY_DELAY_MS = 300;

/**
 * Answers every wake of a battery node with `set_attention`: a sleeping node can't know its pot is dry, so the server
 * tells it at each wake, about 300 ms after its last state or event. The reply first writes that node's samples and
 * waits for the engine, so a dry reading in the same wake already counts. Fire and forget: a reply the node no
 * longer waits for is harmless (it only sets a status colour, never gates water). Errors are logged, never thrown
 * into ingest.
 */
export class WakeReply {
  private timers = new Map<string, ReturnType<typeof setTimeout>>();
  private running = new Set<Promise<void>>();
  private stopped = false;

  constructor(
    private readonly deps: {
      db: Db;
      config: Config;
      writer: SampleWriter;
      settle: () => Promise<void>;
      runtime: () => NodesRuntime | null;
      log: IngestLog;
      delayMs?: number;
      now?: () => Date;
    },
  ) {}

  /** A non-retained state or event from a battery node: (re)starts its reply timer. */
  touch(nodeId: string): void {
    if (this.stopped) return;
    clearTimeout(this.timers.get(nodeId));
    this.timers.set(
      nodeId,
      setTimeout(() => {
        this.timers.delete(nodeId);
        const p = this.fire(nodeId).finally(() => this.running.delete(p));
        this.running.add(p);
      }, this.deps.delayMs ?? REPLY_DELAY_MS),
    );
  }

  /** Resolves once the replies already firing are sent (timers still waiting aren't). */
  async idle(): Promise<void> {
    await Promise.allSettled([...this.running]);
  }

  /** No more replies: pending timers are dropped (the node sleeps after 2 s and asks again at its next wake). */
  stop(): void {
    this.stopped = true;
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
  }

  private async fire(nodeId: string): Promise<void> {
    try {
      const { db, config, writer } = this.deps;
      await writer.flush();
      await this.deps.settle();
      if (this.stopped) return;
      const rt = this.deps.runtime();
      if (!rt?.client.connected) return;
      const [n] = await db.select({ power: node.power, status: node.status }).from(node).where(eq(node.id, nodeId));
      if (n?.power !== "battery" || n.status === "removed") return;
      const settings = await getSettings(db, config);
      const now = this.deps.now?.() ?? clockNow();
      const { state, since } = await computeNodeAttention(db, nodeId, now, settings.timezone, config);
      const color = (settings.status_light_colors ?? SETTINGS_DEFAULTS.status_light_colors)[state];
      const args = { state, color, ...(since !== null && { since }) };
      await rt.publish(
        topic.cmd(nodeId),
        JSON.stringify({ req: randomBytes(4).toString("hex"), cmd: "set_attention", args }),
        {
          retain: false,
        },
      );
      await db.update(node).set({ lastAttention: state }).where(eq(node.id, nodeId));
    } catch (err) {
      this.deps.log.warn({ err: String(err), node: nodeId }, "answering a node's wake failed");
    }
  }
}
