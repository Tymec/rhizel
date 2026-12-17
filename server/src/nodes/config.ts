import { isDeepStrictEqual } from "node:util";
import { type ConfigDesired, type StatusLightColors, topic } from "@rhizel/protocol";
import {
  CHEM_DEFAULT_S,
  SETTINGS_DEFAULTS,
  type StatusLightQuiet,
  TDS_FACTOR_DEFAULT,
  WAKE_DEFAULT_S,
} from "@rhizel/shared";
import { and, eq, inArray, isNull, ne } from "drizzle-orm";
import { clockNow } from "../clock.js";
import type { Executor } from "../db/client.js";
import { entity, node, nodeConfig, setting } from "../db/schema.js";
import { resolveQuietHours } from "./light.js";
import { posixTz } from "./posixTz.js";
import type { NodesRuntime } from "./runtime.js";

type NodeRow = typeof node.$inferSelect;

type GlobalNodeSettings = {
  quiet: StatusLightQuiet;
  colors: StatusLightColors;
  tdsFactor: number;
};

async function readGlobalNodeSettings(tx: Executor): Promise<GlobalNodeSettings> {
  const rows = await tx
    .select()
    .from(setting)
    .where(inArray(setting.key, ["status_light_quiet", "status_light_colors", "tds_factor"]));
  const map = new Map(rows.map((r) => [r.key, r.value]));
  return {
    quiet: (map.get("status_light_quiet") as StatusLightQuiet | undefined) ?? SETTINGS_DEFAULTS.status_light_quiet,
    colors: (map.get("status_light_colors") as StatusLightColors | undefined) ?? SETTINGS_DEFAULTS.status_light_colors,
    tdsFactor: (map.get("tds_factor") as number | undefined) ?? TDS_FACTOR_DEFAULT,
  };
}

/** The wake interval the server wants (the last one it sent, else the node's own, else 3 h). */
export const wantedReportS = (n: NodeRow, last?: Record<string, unknown> | null) =>
  ((last?.intervals as { report_s?: number } | undefined)?.report_s ?? n.reportS ?? WAKE_DEFAULT_S) as number;

/** Whether a node acts as a rack bus master and receives `rack_peers` in `config/desired` (M5c §1.1). */
export function isRackMaster(n: Pick<NodeRow, "role" | "safety">): boolean {
  return n.role === "rack" || n.safety?.bus_role === "master";
}

async function rackPeersFor(
  tx: Executor,
  n: Pick<NodeRow, "id" | "role" | "rackId" | "safety">,
): Promise<string[] | undefined> {
  if (!isRackMaster(n) || !n.rackId) return undefined;
  const rows = await tx
    .select({ id: node.id })
    .from(node)
    .where(and(eq(node.rackId, n.rackId), ne(node.id, n.id), ne(node.status, "removed")));
  return rows.map((r) => r.id).sort();
}

/** What a node should run with (Protocol v0.6 config/desired). */
function desiredFor(
  n: NodeRow,
  tz: string,
  rev: number,
  globalSettings: GlobalNodeSettings,
  entityClasses: ReadonlySet<string>,
  opts: { reportS?: number; attentionAck?: number; rackPeers?: string[] } = {},
): ConfigDesired {
  const hasChem = entityClasses.has("ph") || entityClasses.has("ec");
  const hasTds = entityClasses.has("ec") || entityClasses.has("tds");
  const intervals: { report_s?: number; chem_s?: number } = {};
  if (n.power === "battery") intervals.report_s = opts.reportS ?? wantedReportS(n);
  if (hasChem) intervals.chem_s = n.chemS ?? CHEM_DEFAULT_S;

  const quietHours = resolveQuietHours(globalSettings.quiet, n.lightConfig);

  return {
    rev,
    ...(n.name && { name: n.name }),
    tz: posixTz(tz),
    ...(Object.keys(intervals).length > 0 && { intervals }),
    ...(hasTds && { tds_factor: n.tdsFactor ?? globalSettings.tdsFactor }),
    quiet_hours: quietHours,
    status_light: {
      enabled: n.lightConfig?.enabled ?? true,
      colors: globalSettings.colors,
    },
    ...(n.power === "battery" && opts.attentionAck !== undefined && { attention_ack: opts.attentionAck }),
    ...(opts.rackPeers !== undefined && { rack_peers: opts.rackPeers }),
  };
}

async function liveEntityClasses(tx: Executor, nodeId: string): Promise<Set<string>> {
  const rows = await tx
    .select({ class: entity.class, entityId: entity.entityId })
    .from(entity)
    .where(and(eq(entity.nodeId, nodeId), isNull(entity.goneAt)));
  const set = new Set<string>();
  for (const r of rows) {
    if (r.class) set.add(r.class);
    set.add(r.entityId);
  }
  return set;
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
  opts: { reportS?: number; attentionAck?: number } = {},
): Promise<void> {
  const [n] = await tx.select().from(node).where(eq(node.id, nodeId));
  if (!n || n.status === "removed") return;
  const [last] = await tx.select().from(nodeConfig).where(eq(nodeConfig.nodeId, nodeId)).for("update");
  const globalSettings = await readGlobalNodeSettings(tx);
  const classes = await liveEntityClasses(tx, nodeId);
  const rackPeers = await rackPeersFor(tx, n);
  const now = clockNow();
  const rev = Math.max(Math.floor(now.getTime() / 1000), (last?.rev ?? 0) + 1);
  const prevAck = typeof last?.desired?.attention_ack === "number" ? last.desired.attention_ack : undefined;
  const desired = desiredFor(n, tz, rev, globalSettings, classes, {
    reportS: opts.reportS ?? wantedReportS(n, last?.desired),
    attentionAck: opts.attentionAck ?? prevAck,
    rackPeers,
  });
  const row = { rev, desired: desired as Record<string, unknown>, desiredAt: now, rejected: null };
  await tx
    .insert(nodeConfig)
    .values({ nodeId, ...row })
    .onConflictDoUpdate({ target: nodeConfig.nodeId, set: row });
  await rt.publish(topic.configDesired(nodeId), JSON.stringify(desired), { retain: true });
}

/** After a timezone or global node settings change in Settings: every active node gets its new config. */
export async function republishAll(db: Executor, rt: NodesRuntime, tz: string): Promise<void> {
  const rows = await db.select({ id: node.id }).from(node).where(ne(node.status, "removed"));
  for (const r of rows) {
    try {
      await publishConfig(db, rt, r.id, tz);
    } catch {
      /* continue updating remaining nodes; syncConfigs catches up on reconnect */
    }
  }
}

/**
 * When the broker connects (at start, or back after an outage): every node gets its config again. One whose
 * desired config changed while the broker was away (timezone, TDS factor, status light) gets a new rev; the rest
 * go out unchanged, at the same rev.
 */
export async function syncConfigs(db: Executor, rt: NodesRuntime, tz: string): Promise<void> {
  const rows = await db.select({ id: node.id }).from(node).where(ne(node.status, "removed"));
  for (const r of rows) await resendConfig(db, rt, r.id, tz);
}

/** Republishes config/desired for any rack-master nodes on the given rack IDs so `rack_peers` stays current. */
export async function republishRackMasters(
  tx: Executor,
  rt: NodesRuntime,
  rackIds: (string | null | undefined)[],
  tz: string,
  excludeNodeId?: string,
): Promise<void> {
  const unique = [...new Set(rackIds.filter((id): id is string => Boolean(id)))];
  if (unique.length === 0) return;
  const rows = await tx
    .select({ id: node.id, role: node.role, safety: node.safety })
    .from(node)
    .where(and(inArray(node.rackId, unique), ne(node.status, "removed")));
  for (const r of rows) {
    if (r.id === excludeNodeId) continue;
    if (!isRackMaster(r)) continue;
    try {
      // A savepoint: a failure here rolls back only this master's work, not the caller's transaction.
      await tx.transaction(async (sp) => publishConfig(sp, rt, r.id, tz));
    } catch {
      /* continue updating remaining rack masters */
    }
  }
}

/** The stored config again, or a new one when it has none yet or its desired fields are out of date. */
export async function resendConfig(db: Executor, rt: NodesRuntime, nodeId: string, tz: string): Promise<void> {
  const [n] = await db.select().from(node).where(eq(node.id, nodeId));
  if (!n || n.status === "removed") return;
  const [cfg] = await db.select().from(nodeConfig).where(eq(nodeConfig.nodeId, nodeId));
  if (!cfg) return publishConfig(db, rt, nodeId, tz);
  const globalSettings = await readGlobalNodeSettings(db);
  const classes = await liveEntityClasses(db, nodeId);
  const rackPeers = await rackPeersFor(db, n);
  const prevAck = typeof cfg.desired.attention_ack === "number" ? cfg.desired.attention_ack : undefined;
  const expected = desiredFor(n, tz, cfg.rev, globalSettings, classes, {
    reportS: wantedReportS(n, cfg.desired),
    attentionAck: prevAck,
    rackPeers,
  });
  if (!isDeepStrictEqual(cfg.desired, JSON.parse(JSON.stringify(expected)))) return publishConfig(db, rt, nodeId, tz);
  await rt.publish(topic.configDesired(nodeId), JSON.stringify(cfg.desired), { retain: true });
}
