import {
  CalibrationSampleDataSchema,
  type CmdResult,
  ConfigRejectedDataSchema,
  type EntityState,
  MaintenanceOffDataSchema,
  MaintenanceOnDataSchema,
  type Meta,
  type NodeTopic,
  parsePayload,
  parseTopic,
  type SafetyPayload,
  SensorTestedDataSchema,
  type Status,
} from "@rhizel/protocol";
import { eq } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { node, nodeConfig, nodeEvent } from "../db/schema.js";
import type { EventBus } from "../events/bus.js";
import { handleButtonPress } from "../nodes/button.js";
import { applyMeta } from "../nodes/meta.js";
import type { RpcRunner } from "../nodes/rpc.js";
import type { WakeReply } from "../nodes/wakeReply.js";
import { logSafetyMaintenanceCare } from "../safety/careLog.js";
import { type IngestLog, recordBad } from "./bad.js";
import type { SampleWriter } from "./writer.js";

export type IngestContext = {
  db: Db;
  writer: SampleWriter;
  now: () => Date;
  log: IngestLog;
  /** Node connection changes go here (M5a). */
  bus?: EventBus;
  /** RPC command correlation (M5b). */
  rpc?: RpcRunner;
  /** When each node's last_seen_at was last written (throttle). */
  seen?: Map<string, number>;
  /** Answers a battery node's wake with its attention state (MG design, contract change 3). */
  wake?: WakeReply;
};

/** A node's clock before this is no clock yet (no NTP): its readings take the time they arrived. */
const CLOCK_FLOOR_MS = Date.UTC(2024, 0, 1);
/** A little ahead is clock drift; more is a wrong clock. */
const FUTURE_MS = 5 * 60_000;
/** Raw values are kept 30 days: an older reading has nowhere to go. */
const MAX_AGE_MS = 30 * 86_400_000;
const SEEN_EVERY_MS = 10_000;
const lastSeenWrites = new Map<string, number>();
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
  if (!retained) await touch(ctx, n.id, now);
  switch (t.kind) {
    case "status":
      return onStatus(ctx, n, parsed.value as Status, retained, now);
    case "state":
      onState(ctx, n, t.entity!, parsed.value as EntityState, now, retained);
      if (!retained && n.power === "battery") ctx.wake?.touch(n.id);
      return;
    case "safety":
      return onSafety(ctx, n, parsed.value as SafetyPayload, now);
    case "event":
      // The wake is answered even if handling the event failed: its light must not wait for the next wake.
      try {
        await onEvent(ctx, n.id, parsed.value as { type: string; entity?: string; ts?: number; data?: object }, now);
      } finally {
        if (!retained && n.power === "battery") ctx.wake?.touch(n.id);
      }
      return;
    case "config_reported":
      return onReported(ctx, n.id, parsed.value as { rev: number }, now);
    case "cmd_result":
      ctx.rpc?.onResult(n.id, parsed.value as CmdResult);
      return;
    default:
      // job: validated; handled in M7+.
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
  if (!retained) await touch(ctx, meta.id, now);
}

const event = (ctx: IngestContext, nodeId: string, type: string, time: Date, data: object = {}, entityId?: string) =>
  ctx.db
    .insert(nodeEvent)
    .values({ nodeId, type, time, data: data as Record<string, unknown>, entityId: entityId ?? null });

/**
 * A node's own time when it's believable: after 2024 (it has a clock), at most 5 min ahead, and within the raw
 * retention (a battery node may send readings it kept for a day or more, FW-PWR-01). Null otherwise.
 */
function nodeClock(ts: number | undefined, now: Date): Date | null {
  if (ts === undefined) return null;
  const ms = ts * 1000;
  if (ms < Math.max(CLOCK_FLOOR_MS, now.getTime() - MAX_AGE_MS) || ms > now.getTime() + FUTURE_MS) return null;
  return new Date(ms);
}
const nodeTime = (ts: number | undefined, now: Date) => nodeClock(ts, now) ?? now;

/** last_seen_at, written at most every 10 s per node. */
async function touch(ctx: IngestContext, nodeId: string, now: Date) {
  const seen = ctx.seen ?? lastSeenWrites;
  const last = seen.get(nodeId);
  if (last !== undefined && now.getTime() - last < SEEN_EVERY_MS && now.getTime() >= last) return;
  seen.set(nodeId, now.getTime());
  await ctx.db.update(node).set({ lastSeenAt: now }).where(eq(node.id, nodeId));
}

async function onStatus(ctx: IngestContext, n: NodeRow, s: Status, retained: boolean, now: Date) {
  // A retained status replayed at (re)connect is the broker's latest (an LWT may have fired while the server was
  // away): it's applied, but the change itself happened at an unknown time, so it makes no event.
  const prev = n.conn;
  // A replayed status without a time: if nothing changed, keep when it happened; if it did, the last message
  // is the best guess (an LWT fires a keepalive or so after it).
  const connAt = nodeClock(s.ts, now) ?? (retained ? (prev === s.state ? n.connAt : (n.lastSeenAt ?? now)) : now);
  await ctx.db
    .update(node)
    .set({
      conn: s.state,
      connAt,
      nextWakeAt: s.state === "asleep" && s.next_wake ? new Date(s.next_wake * 1000) : null,
    })
    .where(eq(node.id, n.id));
  if (prev !== s.state || (!retained && s.state === "online")) {
    ctx.bus?.emit({ type: "node", nodeId: n.id, conn: s.state, at: now });
  }
  if (retained) return;
  if (s.state === "online" && (prev === "offline" || prev === "unknown")) await event(ctx, n.id, "came_online", now);
  if (s.state === "offline" && (prev === "online" || prev === "asleep")) await event(ctx, n.id, "went_offline", now);
}

function onState(ctx: IngestContext, n: NodeRow, entityId: string, s: EntityState, now: Date, retained: boolean) {
  const { val, q, ts, volts, mode, until } = s;
  // A retained reading replayed at connect is old news: it keeps its own time, or it's dropped (never "now").
  const at = nodeClock(ts, now);
  if (retained && !at) return;
  const data = {
    ...(volts !== undefined && { volts }),
    ...(mode !== undefined && { mode }),
    ...(until !== undefined && { until }),
  };
  ctx.writer.add({
    time: at ?? now,
    nodeId: n.id,
    entityId,
    value: typeof val === "boolean" ? (val ? 1 : 0) : val,
    quality: q ?? "ok",
    data: Object.keys(data).length ? data : null,
  });
  // Live monthly-test dip confirmation if a wet state arrives while in TEST mode for this probe (M5c §3.1).
  if (
    !retained &&
    n.safety?.state === "TEST" &&
    n.safety.test_entity === entityId &&
    (val === true || val === 1 || q === "fault")
  ) {
    ctx.bus?.emit({
      type: "live",
      event: {
        type: "sensor_test_trigger",
        node_id: n.id,
        entity_id: entityId,
        result: q === "fault" ? "fault" : "ok",
        t: (at ?? now).getTime(),
      },
    });
  }
}

async function onSafety(ctx: IngestContext, n: NodeRow, s: SafetyPayload, now: Date) {
  await ctx.db.update(node).set({ safety: s, safetyAt: now }).where(eq(node.id, n.id));
  ctx.bus?.emit({ type: "safety", nodeId: n.id, rackId: n.rackId ?? null, safety: s, at: now });
  ctx.bus?.emit({
    type: "live",
    event: { type: "safety", node_id: n.id, rack_id: n.rackId ?? null, state: s.state },
  });
}

async function onEvent(
  ctx: IngestContext,
  nodeId: string,
  e: { type: string; entity?: string; ts?: number; data?: object },
  now: Date,
) {
  // ~1 Hz calibration_sample events stream live over SSE and are never persisted to Postgres (M5b).
  if (e.type === "calibration_sample") {
    if (e.entity) {
      const parsed = CalibrationSampleDataSchema.safeParse(e.data);
      if (parsed.success) {
        const d = parsed.data;
        ctx.bus?.emit({
          type: "live",
          event: {
            type: "calibration_sample",
            node_id: nodeId,
            entity_id: e.entity,
            raw: d.raw,
            val: d.val ?? null,
            sigma: d.sigma,
            stable: d.stable,
            stable_s: d.stable_s ?? null,
            temp_c: d.temp_c ?? null,
            t: nodeTime(e.ts, now).getTime(),
          },
        });
      }
    }
    return;
  }
  const evTime = nodeTime(e.ts, now);
  if (e.type === "button_press") {
    // Its own event row (deduped by node + time), then what the press means (MG design, Button). Handled before
    // the wake's states: the node publishes it first and this node's queue keeps the order.
    await handleButtonPress(ctx.db, {
      nodeId,
      pressAt: evTime,
      emit: (event) => ctx.bus?.emit({ type: "live", event }),
      log: ctx.log,
    });
    return;
  }
  await event(ctx, nodeId, e.type, evTime, e.data, e.entity);
  if (e.type === "sensor_tested" && e.entity) {
    const parsed = SensorTestedDataSchema.safeParse(e.data);
    ctx.bus?.emit({
      type: "live",
      event: {
        type: "sensor_test_trigger",
        node_id: nodeId,
        entity_id: e.entity,
        result: parsed.success ? parsed.data.result : "ok",
        t: evTime.getTime(),
      },
    });
  } else if (e.type === "maintenance_on") {
    const parsed = MaintenanceOnDataSchema.safeParse(e.data);
    if (parsed.success) {
      const minutes = Math.max(1, Math.round((parsed.data.until * 1000 - evTime.getTime()) / 60_000));
      await logSafetyMaintenanceCare(ctx.db, {
        nodeId,
        scope: parsed.data.scope,
        action: "on",
        minutes,
        by: parsed.data.by ?? null,
        at: evTime,
      });
    }
  } else if (e.type === "maintenance_off") {
    const parsed = MaintenanceOffDataSchema.safeParse(e.data);
    if (parsed.success) {
      await logSafetyMaintenanceCare(ctx.db, {
        nodeId,
        scope: parsed.data.scope,
        action: "off",
        by: parsed.data.by ?? null,
        reason: parsed.data.reason ?? null,
        at: evTime,
      });
    }
  } else if (e.type === "config_rejected") {
    const parsed = ConfigRejectedDataSchema.safeParse(e.data);
    await ctx.db
      .update(nodeConfig)
      .set({ rejected: parsed.success ? parsed.data.reasons : ["rejected"] })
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
