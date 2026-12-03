import crypto from "node:crypto";
import { type CmdResult, topic } from "@rhizel/protocol";
import { eq } from "drizzle-orm";
import type { Executor } from "../db/client.js";
import { node } from "../db/schema.js";
import { HttpError, NotFoundError } from "../errors.js";
import type { NodesRuntime } from "./runtime.js";

const DEFAULT_TIMEOUT_MS = 30_000;

type Pending = {
  nodeId: string;
  resolve: (data: Record<string, unknown>) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
};

/** Correlates server→node `cmd` requests with `cmd/result` replies by `req` (M5b). */
export class RpcRunner {
  private pending = new Map<string, Pending>();

  get pendingCount(): number {
    return this.pending.size;
  }

  onResult(nodeId: string, msg: CmdResult): void {
    const entry = this.pending.get(msg.req);
    if (!entry || entry.nodeId !== nodeId) return;
    this.pending.delete(msg.req);
    clearTimeout(entry.timer);
    if (msg.ok) {
      entry.resolve((msg.data ?? {}) as Record<string, unknown>);
    } else {
      entry.reject(new HttpError(409, "conflict", msg.error ?? "Command failed on node", { node_error: msg.error }));
    }
  }

  cancelAll(reason = "The broker connection was lost before the node replied."): void {
    for (const [req, entry] of this.pending) {
      this.pending.delete(req);
      clearTimeout(entry.timer);
      entry.reject(new HttpError(503, "unavailable", reason));
    }
  }

  async send(
    rt: Pick<NodesRuntime, "client" | "publish">,
    db: Executor,
    nodeId: string,
    cmd: string,
    args?: Record<string, unknown>,
    opts: { timeoutMs?: number; skipConnCheck?: boolean } = {},
  ): Promise<Record<string, unknown>> {
    if (!rt.client.connected) {
      throw new HttpError(503, "unavailable", "The broker isn't reachable right now. Try again in a moment.");
    }
    if (!opts.skipConnCheck) {
      const [n] = await db
        .select({ id: node.id, status: node.status, conn: node.conn })
        .from(node)
        .where(eq(node.id, nodeId));
      if (!n || n.status === "removed") throw new NotFoundError("Node");
      if (n.conn === "asleep") {
        throw new HttpError(409, "conflict", "Wake the node — hold its button 3 s or plug in USB — then try again.", {
          reason: "node_asleep",
        });
      }
      if (n.conn !== "online") {
        throw new HttpError(409, "conflict", "Node is offline right now.", { reason: "node_offline" });
      }
    }

    const req = crypto.randomBytes(4).toString("hex");
    const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;

    return new Promise<Record<string, unknown>>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(req);
        reject(new HttpError(504, "unavailable", "Node did not reply in time.", { reason: "timeout" }));
      }, timeoutMs);
      this.pending.set(req, { nodeId, resolve, reject, timer });

      const payload = JSON.stringify({ req, cmd, ...(args !== undefined && { args }) });
      rt.publish(topic.cmd(nodeId), payload, { retain: false }).catch((err) => {
        const entry = this.pending.get(req);
        if (entry) {
          this.pending.delete(req);
          clearTimeout(entry.timer);
          reject(err instanceof Error ? err : new Error(String(err)));
        }
      });
    });
  }
}

export function sendCommand(
  rt: NodesRuntime,
  db: Executor,
  nodeId: string,
  cmd: string,
  args?: Record<string, unknown>,
  opts?: { timeoutMs?: number; skipConnCheck?: boolean },
): Promise<Record<string, unknown>> {
  return rt.rpc.send(rt, db, nodeId, cmd, args, opts);
}
