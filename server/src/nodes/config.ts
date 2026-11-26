import { type ConfigDesired, topic } from "@rhizel/protocol";
import { WAKE_DEFAULT_S } from "@rhizel/shared";
import { eq, ne } from "drizzle-orm";
import type { Executor } from "../db/client.js";
import { node, nodeConfig } from "../db/schema.js";
import { posixTz } from "./posixTz.js";
import type { NodesRuntime } from "./runtime.js";

type NodeRow = typeof node.$inferSelect;

/** The wake interval the server wants (the last one it sent, else the node's own, else 3 h). */
export const wantedReportS = (n: NodeRow, last?: Record<string, unknown> | null) =>
  ((last?.intervals as { report_s?: number } | undefined)?.report_s ?? n.reportS ?? WAKE_DEFAULT_S) as number;

/** What a node should run with (03 §3 config/desired): its name, the Settings timezone, a battery node's wake. */
export function desiredFor(n: NodeRow, tz: string, rev: number, reportS?: number): ConfigDesired {
  return {
    rev,
    ...(n.name && { name: n.name }),
    tz: posixTz(tz),
    ...(n.power === "battery" && { intervals: { report_s: reportS ?? wantedReportS(n) } }),
  };
}

/**
 * Sends a node its config, retained so a sleeping node gets it at its next wake. `rev` is the Unix time of the
 * change (contract change 5), or one more than the last when two changes share a second.
 */
export async function publishConfig(
  tx: Executor,
  rt: NodesRuntime,
  nodeId: string,
  tz: string,
  opts: { reportS?: number } = {},
): Promise<void> {
  const [n] = await tx.select().from(node).where(eq(node.id, nodeId));
  if (!n || n.status === "removed") return;
  const [last] = await tx.select().from(nodeConfig).where(eq(nodeConfig.nodeId, nodeId)).for("update");
  const now = new Date();
  const rev = Math.max(Math.floor(now.getTime() / 1000), (last?.rev ?? 0) + 1);
  const desired = desiredFor(n, tz, rev, opts.reportS ?? wantedReportS(n, last?.desired));
  const row = { rev, desired: desired as Record<string, unknown>, desiredAt: now, rejected: null };
  await tx
    .insert(nodeConfig)
    .values({ nodeId, ...row })
    .onConflictDoUpdate({ target: nodeConfig.nodeId, set: row });
  await rt.publish(topic.configDesired(nodeId), JSON.stringify(desired), { retain: true });
}

/** After a timezone change in Settings: every node gets its new config. */
export async function republishAll(db: Executor, rt: NodesRuntime, tz: string): Promise<void> {
  const rows = await db.select({ id: node.id }).from(node).where(ne(node.status, "removed"));
  for (const r of rows) await publishConfig(db, rt, r.id, tz);
}

/**
 * When the broker connects (at start, or back after an outage): every node gets its config again. One that
 * changed while the broker was away (a new timezone) gets a new rev; the rest go out unchanged, at the same rev,
 * which a node that has them ignores (a broker that lost its retained messages has none to give).
 */
export async function syncConfigs(db: Executor, rt: NodesRuntime, tz: string): Promise<void> {
  const rows = await db.select({ id: node.id }).from(node).where(ne(node.status, "removed"));
  for (const r of rows) await resendConfig(db, rt, r.id, tz);
}

/** The stored config again, or a new one when it has none yet or its timezone is out of date. */
export async function resendConfig(db: Executor, rt: NodesRuntime, nodeId: string, tz: string): Promise<void> {
  const [cfg] = await db.select().from(nodeConfig).where(eq(nodeConfig.nodeId, nodeId));
  if (!cfg || cfg.desired.tz !== posixTz(tz)) return publishConfig(db, rt, nodeId, tz);
  await rt.publish(topic.configDesired(nodeId), JSON.stringify(cfg.desired), { retain: true });
}
