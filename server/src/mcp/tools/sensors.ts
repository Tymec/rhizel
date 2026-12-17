import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  ENV_METRICS,
  ENV_TARGETS,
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
import { envSeries } from "../../env/readings.js";
import { HttpError } from "../../errors.js";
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

const RANGE_MS = { "24h": 86_400_000, "7d": 7 * 86_400_000, "30d": 30 * 86_400_000, "1y": 365 * 86_400_000 } as const;

/** Hand readings of light or probe temperature: up to 200 points, buckets with min / avg / max beyond that. */
function handSeries(rows: { time: string; value: number }[]) {
  const stats = rows.length
    ? {
        n: rows.length,
        min: Math.min(...rows.map((r) => r.value)),
        max: Math.max(...rows.map((r) => r.value)),
        avg: Math.round((rows.reduce((a, r) => a + r.value, 0) / rows.length) * 1000) / 1000,
      }
    : null;
  if (rows.length <= MAX) return { points: rows.map((r) => ({ ...r, source: "hand" as const })), stats };
  const t0 = Date.parse(rows[0]!.time);
  const span = Date.parse(rows.at(-1)!.time) - t0 || 1;
  const buckets = new Map<number, { time: string; values: number[] }>();
  for (const r of rows) {
    const i = Math.min(MAX - 1, Math.floor(((Date.parse(r.time) - t0) / span) * MAX));
    const b = buckets.get(i) ?? { time: r.time, values: [] };
    b.values.push(r.value);
    buckets.set(i, b);
  }
  return {
    points: [...buckets.values()].map((b) => ({
      time: b.time,
      value: Math.round((b.values.reduce((a, v) => a + v, 0) / b.values.length) * 1000) / 1000,
      min: Math.min(...b.values),
      max: Math.max(...b.values),
      source: "hand" as const,
    })),
    stats,
  };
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
        "Sensor alerts: what's wrong now (water too warm, a node offline, battery low…) and what cleared in the last 30 days. Open ones first, urgent (critical) first. Filter by system (its own, its reservoir's and its nodes').",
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
        "Node values over time, at most 200 points with min / average / max: a system's metric (system_id + metric: ph, ec, water_c, air_c, humidity_pct; with its targets, hand readings and care) or any node sensor (node_id + entity_id). Or hand readings of light and heater probe temperature: target_type (area, system, vessel, plant, equipment) + target_id + metric lux (lux on a space or plant) or probe_c (on equipment), each point marked source hand. Ranges 24h, 7d, 30d, 1y.",
      inputSchema: {
        system_id: z.uuid().optional(),
        metric: z.enum([...TARGET_METRICS, ...ENV_METRICS]).optional(),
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
        const isEnv = metric === "lux" || metric === "probe_c";
        if (isEnv || target_type !== undefined || target_id !== undefined) {
          if (!isEnv || !target_type || !target_id || system_id || node_id || entity_id)
            throw new HttpError(
              400,
              "invalid_input",
              "For light or probe readings give target_type, target_id and metric (lux or probe_c), and nothing else.",
            );
          if ((metric === "lux") === (target_type === "equipment"))
            throw new HttpError(
              400,
              "invalid_input",
              "lux is read on an area, system, vessel or plant; probe_c on equipment.",
            );
          const now = clockNow();
          const rows = await envSeries(db, { type: target_type, id: target_id }, metric, {
            from: new Date(now.getTime() - RANGE_MS[range]),
            to: now,
          });
          return { ...handSeries(rows), unit: metric === "lux" ? "lx" : "°C" };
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
