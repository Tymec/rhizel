import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  ENV_METRICS,
  ENV_TARGETS,
  EXT_METRICS,
  type ExtMetric,
  NodeIdSchema,
  SERIES_RANGES,
  type SeriesPoint,
  type SeriesView,
  TARGET_METRICS,
  TargetInputSchema,
} from "@rhizel/shared";
import { z } from "zod";
import { assertScope } from "../../care/logs.js";
import { clockNow } from "../../clock.js";
import { HttpError } from "../../errors.js";
import { envSeriesFor } from "../../external/read.js";
import { entitySeries, systemSeries } from "../../nodes/series.js";
import { ackAlert, listAlerts } from "../../rules/alerts.js";
import { listTargets, putTargets } from "../../rules/targets.js";
import type { McpDeps } from "../server.js";
import { run } from "./result.js";

const READ = { readOnlyHint: true, openWorldHint: false } as const;
const WRITE = { readOnlyHint: false, destructiveHint: false, openWorldHint: false } as const;
const MAX = 200;

/** Down to at most 200 points: equal time buckets, each its average (gaps stay gaps). */
function thin(points: SeriesPoint[], max = MAX): SeriesPoint[] {
  if (points.length <= max) return points;
  const t0 = points[0]![0];
  const span = points.at(-1)![0] - t0 || 1;
  const buckets = new Map<number, { t: number; sum: number; n: number }>();
  for (const [t, v] of points) {
    const i = Math.min(max - 1, Math.floor(((t - t0) / span) * max));
    const b = buckets.get(i) ?? { t, sum: 0, n: 0 };
    if (v !== null) {
      b.sum += v;
      b.n++;
    }
    buckets.set(i, b);
  }
  return [...buckets.values()].map((b): SeriesPoint => [b.t, b.n ? Math.round((b.sum / b.n) * 1000) / 1000 : null]);
}

type EnvOut = { time: string; value: number; source: "hand" | "device"; id?: string; min?: number; max?: number };

/** Down to `max` points in equal time buckets: each the average, with the min and max it covers. */
function bucketed(points: EnvOut[], max: number): EnvOut[] {
  if (points.length <= max) return points;
  const t0 = Date.parse(points[0]!.time);
  const span = Date.parse(points.at(-1)!.time) - t0 || 1;
  const buckets = new Map<number, { time: string; values: number[]; lo: number; hi: number }>();
  for (const p of points) {
    const i = Math.min(max - 1, Math.floor(((Date.parse(p.time) - t0) / span) * max));
    const b = buckets.get(i) ?? { time: p.time, values: [], lo: Infinity, hi: -Infinity };
    b.values.push(p.value);
    b.lo = Math.min(b.lo, p.min ?? p.value);
    b.hi = Math.max(b.hi, p.max ?? p.value);
    buckets.set(i, b);
  }
  const source = points[0]!.source;
  return [...buckets.values()].map((b) => ({
    time: b.time,
    value: Math.round((b.values.reduce((a, v) => a + v, 0) / b.values.length) * 1000) / 1000,
    min: b.lo,
    max: b.hi,
    source,
  }));
}

/**
 * Light, probe and device values (MQ): up to 200 points, each marked hand or device. Hand readings keep their ids
 * while they fit; past 200 each source is thinned on its own (hand readings get at least half), so a busy device
 * never hides the grower's own readings.
 */
function envOut(points: EnvOut[]) {
  const stats = points.length
    ? {
        n: points.length,
        min: Math.min(...points.map((r) => r.min ?? r.value)),
        max: Math.max(...points.map((r) => r.max ?? r.value)),
        avg: Math.round((points.reduce((a, r) => a + r.value, 0) / points.length) * 1000) / 1000,
      }
    : null;
  if (points.length <= MAX) return { points, stats };
  const hand = points.filter((p) => p.source === "hand");
  const device = points.filter((p) => p.source === "device");
  const handKept = bucketed(hand, MAX - Math.min(device.length, MAX / 2));
  const deviceKept = bucketed(device, MAX - handKept.length);
  return { points: [...handKept, ...deviceKept].sort((a, b) => a.time.localeCompare(b.time)), stats };
}

const forAssistant = (v: SeriesView) => ({
  points: thin(v.points).map(([t, value]) => ({ time: new Date(t).toISOString(), value })),
  stats: v.stats,
  unit: v.unit,
  binary: v.binary,
  limits: v.limits,
  plants_range: v.band,
  offline: v.gaps.map(([a, b]) => ({ from: new Date(a).toISOString(), to: new Date(b).toISOString() })),
  hand_readings: v.manual.map(([t, value]) => ({ time: new Date(t).toISOString(), value })),
  care: v.care.map((c) => ({ time: new Date(c.t).toISOString(), kind: c.kind })),
});

/** Alerts, charts and targets (M5a). Notification categories stay in the app (settings). */
export function registerSensorTools(server: McpServer, { db, bus }: McpDeps): void {
  server.registerTool(
    "list_alerts",
    {
      title: "List alerts",
      description:
        "Sensor alerts: what's wrong now (water low or too warm, a node offline, a water level sensor in fault, battery low…) and what cleared in the last 30 days. Open ones first, urgent (critical) first. Filter by system (its own, its reservoir's and its nodes').",
      inputSchema: { system_id: z.uuid().optional(), open_only: z.boolean().optional() },
      annotations: READ,
    },
    ({ system_id, open_only }) =>
      run(async () => ({ alerts: await listAlerts(db, { ...(system_id && { system_id }), open: !!open_only }) })),
  );

  server.registerTool(
    "get_series",
    {
      title: "Get series",
      description:
        "Node values over time, at most 200 points with min / average / max: a system's metric (system_id + metric: ph, ec, water_c, air_c, humidity_pct; with its targets, hand readings and care) or any node sensor (node_id + entity_id). Or a place's or equipment's light, probe and external device values: target_type (area, system, vessel, plant, equipment) + target_id + metric: lux, air_c or rh on an area, system, vessel or plant; probe_c, watts or on (1 on, 0 off) on equipment. Each point is marked source hand (logged by hand, with its id) or device (an external device; thinned points carry min and max). Ranges 24h, 7d, 30d, 1y.",
      inputSchema: {
        system_id: z.uuid().optional(),
        metric: z.enum([...new Set([...TARGET_METRICS, ...ENV_METRICS, ...EXT_METRICS])]).optional(),
        target_type: z.enum(ENV_TARGETS).optional(),
        target_id: z.uuid().optional(),
        node_id: NodeIdSchema.optional(),
        entity_id: z.string().min(1).max(64).optional(),
        range: z.enum(SERIES_RANGES),
      },
      annotations: READ,
    },
    ({ system_id, metric, node_id, entity_id, range, target_type, target_id }) =>
      run(async () => {
        const isEnv =
          target_type !== undefined ||
          target_id !== undefined ||
          (metric !== undefined && !(TARGET_METRICS as readonly string[]).includes(metric));
        if (isEnv) {
          if (!metric || !target_type || !target_id || system_id || node_id || entity_id)
            throw new HttpError(
              400,
              "invalid_input",
              "For light, probe or device values give target_type, target_id and metric, and nothing else.",
            );
          if (!(EXT_METRICS as readonly string[]).includes(metric))
            throw new HttpError(400, "invalid_input", `${metric} is a node metric: give system_id instead.`);
          const series = await envSeriesFor(
            db,
            { target_type, target_id, metric: metric as ExtMetric, range },
            clockNow(),
          );
          return { ...envOut(series.points), unit: series.unit };
        }
        const bySystem = system_id !== undefined || metric !== undefined;
        const bySensor = node_id !== undefined || entity_id !== undefined;
        if (bySystem === bySensor || (bySystem && (!system_id || !metric)) || (bySensor && (!node_id || !entity_id)))
          throw new HttpError(400, "invalid_input", "Give either system_id and metric, or node_id and entity_id.");
        if (system_id && metric) {
          await assertScope(db, "system", system_id);
          return forAssistant(await systemSeries(db, system_id, metric as (typeof TARGET_METRICS)[number], range));
        }
        return forAssistant(await entitySeries(db, node_id!, entity_id!, range));
      }),
  );

  server.registerTool(
    "ack_alert",
    {
      title: "Acknowledge alert",
      description:
        'Say "Got it" to an alert: it stops repeating and leaves Today, but stays open until the condition clears (an alert can\'t be closed by hand).',
      inputSchema: { alert_id: z.uuid() },
      annotations: WRITE,
    },
    ({ alert_id }) =>
      run(async () => {
        const view = await db.transaction((tx) => ackAlert(tx, alert_id));
        bus?.emit({
          type: "live",
          event: { type: "alert", id: view.id, change: "acked", system_ids: view.scope.system_ids },
        });
        return view;
      }),
  );

  server.registerTool(
    "set_targets",
    {
      title: "Set targets",
      description:
        "A system's own targets per metric (ph, ec, water_c, air_c, humidity_pct): min / max, and optional crit_min / crit_max (outside them is an Urgent alert). null puts a metric back to the plants' range (water_c: the built-in 15–24, urgent above 26; air_c and humidity_pct: no limits, so no alerts, as the plants' range only draws the chart band). Water metrics of a reservoir several systems share are set on the reservoir's own system.",
      inputSchema: {
        system_id: z.uuid(),
        targets: z.partialRecord(z.enum(TARGET_METRICS), TargetInputSchema.nullable()),
      },
      annotations: WRITE,
    },
    ({ system_id, targets }) =>
      run(async () => {
        await db.transaction((tx) => putTargets(tx, system_id, targets));
        return { targets: await listTargets(db, system_id) };
      }),
  );
}
