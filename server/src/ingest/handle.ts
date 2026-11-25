import { type EntityState, type Meta, type NodeTopic, parsePayload, parseTopic, type Status } from "@rhizel/protocol";
import { eq } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { node, nodeConfig, nodeEvent } from "../db/schema.js";
import { applyMeta } from "../nodes/meta.js";
import { type IngestLog, recordBad } from "./bad.js";
import type { SampleWriter } from "./writer.js";

export type IngestContext = { db: Db; writer: SampleWriter; now: () => Date; log: IngestLog };

const DAY_MS = 86_400_000;
type NodeRow = typeof node.$inferSelect;

/** One MQTT message. Never throws for anything a node sends (design §4); unknown and removed nodes are dropped. */
export async function handleMessage(ctx: IngestContext, topic: string, payload: Buffer, retained: boolean) {
  const t = parseTopic(topic);
  if (!t || !("node" in t)) return;
  const now = ctx.now();
  const [n] = await ctx.db.select().from(node).where(eq(node.id, t.node));
  if (n?.status === "removed") return;
  // Our own messages (config/desired, set, cmd) come back to us through rhizel/#.
  if (t.kind === "config_desired" || t.kind === "set" || t.kind === "cmd") return;
  const parsed = parsePayload(t.kind, payload);
  if (!parsed.ok) {
    if (n) await recordBad(ctx.db, n.id, topic, parsed.error, now, ctx.log);
    return;
  }
  if (t.kind === "meta") return onMeta(ctx, t, n, parsed.value as Meta, retained, topic, now);
  if (!n) {
    ctx.log.debug({ topic }, "message from a node that hasn't described itself");
    return;
  }
  if (!retained) await ctx.db.update(node).set({ lastSeenAt: now }).where(eq(node.id, n.id));
  switch (t.kind) {
    case "status":
      return onStatus(ctx, n, parsed.value as Status, retained, now);
    case "state":
      return onState(ctx, n.id, t.entity!, parsed.value as EntityState, now);
    case "event":
      return onEvent(ctx, n.id, parsed.value as { type: string; entity?: string; ts?: number; data?: object }, now);
    case "config_reported":
      return onReported(ctx, n.id, parsed.value as { rev: number }, now);
    default:
      // safety, job, cmd/result: validated; M2 has nothing to do with them yet.
      return;
  }
}

async function onMeta(
  ctx: IngestContext,
  t: NodeTopic,
  n: NodeRow | undefined,
  meta: Meta,
  retained: boolean,
  topic: string,
  now: Date,
) {
  if (meta.id !== t.node) {
    if (n) await recordBad(ctx.db, n.id, topic, `meta id ${meta.id} doesn't match its topic`, now, ctx.log);
    return;
  }
  await ctx.db.transaction((tx) => applyMeta(tx, meta, now));
  if (!retained) await ctx.db.update(node).set({ lastSeenAt: now }).where(eq(node.id, meta.id));
}

const event = (ctx: IngestContext, nodeId: string, type: string, time: Date, data: object = {}, entityId?: string) =>
  ctx.db
    .insert(nodeEvent)
    .values({ nodeId, type, time, data: data as Record<string, unknown>, entityId: entityId ?? null });

/** A node's own time, unless it has none or is more than a day off (no NTP yet): then the time it arrived. */
const nodeTime = (ts: number | undefined, now: Date) =>
  ts !== undefined && Math.abs(ts * 1000 - now.getTime()) <= DAY_MS ? new Date(ts * 1000) : now;

async function onStatus(ctx: IngestContext, n: NodeRow, s: Status, retained: boolean, now: Date) {
  // A retained status replayed at (re)connect is the broker's latest (an LWT may have fired while the server was
  // away): it's applied, but the change itself happened at an unknown time, so it makes no event.
  const prev = n.conn;
  await ctx.db
    .update(node)
    .set({
      conn: s.state,
      connAt: nodeTime(s.ts, now),
      nextWakeAt: s.state === "asleep" && s.next_wake ? new Date(s.next_wake * 1000) : null,
    })
    .where(eq(node.id, n.id));
  if (retained) return;
  if (s.state === "online" && (prev === "offline" || prev === "unknown")) await event(ctx, n.id, "came_online", now);
  if (s.state === "offline" && (prev === "online" || prev === "asleep")) await event(ctx, n.id, "went_offline", now);
}

function onState(ctx: IngestContext, nodeId: string, entityId: string, s: EntityState, now: Date) {
  const { val, q, ts, volts, mode, until } = s;
  const data = {
    ...(volts !== undefined && { volts }),
    ...(mode !== undefined && { mode }),
    ...(until !== undefined && { until }),
  };
  ctx.writer.add({
    time: nodeTime(ts, now),
    nodeId,
    entityId,
    value: typeof val === "boolean" ? (val ? 1 : 0) : val,
    quality: q ?? "ok",
    data: Object.keys(data).length ? data : null,
  });
}

async function onEvent(
  ctx: IngestContext,
  nodeId: string,
  e: { type: string; entity?: string; ts?: number; data?: object },
  now: Date,
) {
  await event(ctx, nodeId, e.type, nodeTime(e.ts, now), e.data, e.entity);
  if (e.type === "config_rejected") {
    const reasons = (e.data as { reasons?: unknown } | undefined)?.reasons;
    await ctx.db
      .update(nodeConfig)
      .set({ rejected: Array.isArray(reasons) ? reasons.map(String) : ["rejected"] })
      .where(eq(nodeConfig.nodeId, nodeId));
  }
}

async function onReported(ctx: IngestContext, nodeId: string, r: { rev: number }, now: Date) {
  const [c] = await ctx.db.select().from(nodeConfig).where(eq(nodeConfig.nodeId, nodeId));
  if (!c) return;
  const fresh = c.reportedRev !== r.rev && r.rev === c.rev;
  const reportS = (r as { intervals?: { report_s?: number } }).intervals?.report_s;
  if (reportS) await ctx.db.update(node).set({ reportS }).where(eq(node.id, nodeId));
  await ctx.db
    .update(nodeConfig)
    .set({
      reportedRev: r.rev,
      reported: r as Record<string, unknown>,
      reportedAt: now,
      ...(r.rev === c.rev && { rejected: null }),
    })
    .where(eq(nodeConfig.nodeId, nodeId));
  if (fresh) await event(ctx, nodeId, "config_applied", now, { rev: r.rev });
}
