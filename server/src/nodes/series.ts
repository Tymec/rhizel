import {
  type CareKind,
  ROLE_METRIC,
  type SeriesPoint,
  type SeriesRange,
  type SeriesView,
  type TargetMetric,
} from "@rhizel/shared";
import { and, eq, sql } from "drizzle-orm";
import { clockNow } from "../clock.js";
import type { Executor } from "../db/client.js";
import { entity } from "../db/schema.js";
import { NotFoundError } from "../errors.js";
import { effectiveLimits } from "../rules/targets.js";

const DAY = 86_400_000;
const RANGE_MS: Record<SeriesRange, number> = { "24h": DAY, "7d": 7 * DAY, "30d": 30 * DAY, "1y": 365 * DAY };
/** Points per line (design §4). */
const MAX_POINTS = 2000;
/** Care that changes a value, shown as marks under the axis. */
const CARE_MARKS: CareKind[] = ["ph_adjust", "ec_adjust", "reservoir_change", "top_up", "change_water"];

type Window = { from: number; to: number };

/** Raw samples for 24 h, 5-minute averages for 7 and 30 days, hourly for a year; thinned to ≤ 2000 buckets. */
async function points(db: Executor, nodeId: string, entityId: string, range: SeriesRange, w: Window) {
  const stepS = Math.max(
    range === "24h" ? 1 : range === "1y" ? 3600 : 300,
    Math.ceil((w.to - w.from) / 1000 / MAX_POINTS),
  );
  const step = sql.raw(`'${stepS} seconds'`);
  const from = new Date(w.from).toISOString();
  const to = new Date(w.to).toISOString();
  const raw = (since: string) => sql`
    SELECT extract(epoch FROM time_bucket(${step}::interval, time)) * 1000 AS t,
      avg(value) FILTER (WHERE quality = 'ok') AS v
    FROM sample WHERE node_id = ${nodeId} AND entity_id = ${entityId}
      AND time >= ${since}::timestamptz AND time < ${to}::timestamptz
    GROUP BY 1`;
  let q: ReturnType<typeof sql>;
  if (range === "24h") q = sql`${raw(from)} ORDER BY 1`;
  else {
    // The rollup up to its newest bucket, then the raw values it hasn't folded in yet.
    const table = sql.raw(range === "1y" ? "sample_1h" : "sample_5m");
    const width = sql.raw(range === "1y" ? "'1 hour'" : "'5 minutes'");
    q = sql`
      WITH roll AS (
        SELECT bucket, avg, n FROM ${table}
        WHERE node_id = ${nodeId} AND entity_id = ${entityId}
          AND bucket >= ${from}::timestamptz AND bucket < ${to}::timestamptz
      ), edge AS (SELECT coalesce(max(bucket) + ${width}::interval, ${from}::timestamptz) AS at FROM roll)
      SELECT * FROM (
        SELECT extract(epoch FROM time_bucket(${step}::interval, bucket)) * 1000 AS t,
          sum(avg * n) / nullif(sum(n), 0) AS v
        FROM roll GROUP BY 1
        UNION ALL
        SELECT extract(epoch FROM time_bucket(${step}::interval, time)) * 1000 AS t,
          avg(value) FILTER (WHERE quality = 'ok') AS v
        FROM sample WHERE node_id = ${nodeId} AND entity_id = ${entityId}
          AND time >= (SELECT at FROM edge) AND time < ${to}::timestamptz
        GROUP BY 1
      ) x ORDER BY 1`;
  }
  const rows = (await db.execute(q)) as unknown as { t: string | number; v: number | null }[];
  return rows.map((r): SeriesPoint => [Number(r.t), r.v === null ? null : Number(r.v)]);
}

async function gaps(db: Executor, nodeIds: string[], w: Window): Promise<[number, number][]> {
  if (!nodeIds.length) return [];
  const rows = (await db.execute(sql`
    SELECT node_id, type, time FROM node_event
    WHERE type IN ('went_offline', 'came_online') AND node_id IN (${sql.join(
      nodeIds.map((n) => sql`${n}`),
      sql`, `,
    )})
      AND time >= ${new Date(w.from - 30 * DAY).toISOString()}::timestamptz AND time < ${new Date(w.to).toISOString()}::timestamptz
    ORDER BY node_id, time`)) as unknown as { node_id: string; type: string; time: string }[];
  const out: [number, number][] = [];
  const open = new Map<string, number>();
  for (const r of rows) {
    const t = new Date(r.time).getTime();
    if (r.type === "went_offline") open.set(r.node_id, open.get(r.node_id) ?? t);
    else if (open.has(r.node_id)) {
      const from = open.get(r.node_id)!;
      open.delete(r.node_id);
      if (t > w.from) out.push([Math.max(from, w.from), t]);
    }
  }
  for (const from of open.values()) out.push([Math.max(from, w.from), w.to]);
  return out.sort((a, b) => a[0] - b[0]);
}

function stats(points: SeriesPoint[]): SeriesView["stats"] {
  const vs = points.map((p) => p[1]).filter((v): v is number => v !== null);
  if (!vs.length) return null;
  return { min: Math.min(...vs), avg: vs.reduce((a, b) => a + b, 0) / vs.length, max: Math.max(...vs) };
}

const windowOf = (range: SeriesRange, now: Date): Window => ({
  from: now.getTime() - RANGE_MS[range],
  to: now.getTime() + 1,
});

/** Any sensor of a node, bound or not (design §4). */
export async function entitySeries(
  db: Executor,
  nodeId: string,
  entityId: string,
  range: SeriesRange,
  now = clockNow(),
): Promise<SeriesView> {
  const [e] = await db
    .select()
    .from(entity)
    .where(and(eq(entity.nodeId, nodeId), eq(entity.entityId, entityId)));
  if (!e) throw new NotFoundError("No such sensor");
  const w = windowOf(range, now);
  const pts = await points(db, nodeId, entityId, range, w);
  return {
    points: pts,
    binary: e.kind === "binary_sensor",
    unit: e.unit,
    stats: stats(pts),
    manual: [],
    care: [],
    gaps: await gaps(db, [nodeId], w),
    limits: {},
    band: null,
  };
}

/**
 * A system's metric across every node it had over the range (each clipped to its time on the system or its
 * reservoir), with hand-logged readings, care marks and the targets.
 */
export async function systemSeries(
  db: Executor,
  systemId: string,
  metric: TargetMetric,
  range: SeriesRange,
  now = clockNow(),
): Promise<SeriesView> {
  const w = windowOf(range, now);
  const roles = Object.entries(ROLE_METRIC)
    .filter(([, m]) => m === metric)
    .map(([r]) => r);
  const bindings = (await db.execute(sql`
    SELECT b.node_id, b.entity_id, b.valid_from, b.valid_to, e.unit FROM binding b
    LEFT JOIN entity e ON e.node_id = b.node_id AND e.entity_id = b.entity_id
    WHERE b.role IN (${sql.join(
      roles.map((r) => sql`${r}`),
      sql`, `,
    )})
      AND (b.valid_to IS NULL OR b.valid_to > ${new Date(w.from).toISOString()}::timestamptz)
      AND b.valid_from < ${new Date(w.to).toISOString()}::timestamptz
      AND ((b.target_type = 'system' AND b.target_id = ${systemId})
        OR (b.target_type = 'reservoir' AND b.target_id IN (
          SELECT id FROM reservoir WHERE system_id = ${systemId}
          UNION SELECT reservoir_id FROM site WHERE system_id = ${systemId} AND reservoir_id IS NOT NULL)))
    ORDER BY b.valid_from`)) as unknown as {
    node_id: string;
    entity_id: string;
    valid_from: string;
    valid_to: string | null;
    unit: string | null;
  }[];
  const all: SeriesPoint[] = [];
  for (const b of bindings) {
    const part = {
      from: Math.max(w.from, new Date(b.valid_from).getTime()),
      to: Math.min(w.to, b.valid_to ? new Date(b.valid_to).getTime() : w.to),
    };
    // The query keeps to the binding's time; a bucket can start a little before it (alignment): it's drawn at the start.
    for (const [t, v] of await points(db, b.node_id, b.entity_id, range, part)) all.push([Math.max(t, part.from), v]);
  }
  all.sort((a, b) => a[0] - b[0]);
  const from = new Date(w.from).toISOString();
  const manual =
    metric === "ph" || metric === "ec" || metric === "water_c"
      ? ((await db.execute(sql`
          SELECT time, value FROM manual_reading
          WHERE scope_type = 'system' AND scope_id = ${systemId} AND metric = ${metric} AND time >= ${from}::timestamptz
          ORDER BY time`)) as unknown as { time: string; value: number }[])
      : [];
  const care = (await db.execute(sql`
    SELECT time, kind FROM maintenance
    WHERE scope_type = 'system' AND scope_id = ${systemId} AND time >= ${from}::timestamptz
      AND kind IN (${sql.join(
        CARE_MARKS.map((k) => sql`${k}`),
        sql`, `,
      )})
    ORDER BY time`)) as unknown as { time: string; kind: CareKind }[];
  const { limits, band } = await effectiveLimits(db, systemId, metric);
  return {
    points: all,
    binary: false,
    unit: bindings[0]?.unit ?? null,
    stats: stats(all),
    manual: manual.map((m) => [new Date(m.time).getTime(), m.value]),
    care: care.map((c) => ({ t: new Date(c.time).getTime(), kind: c.kind })),
    gaps: await gaps(db, [...new Set(bindings.map((b) => b.node_id))], w),
    limits,
    band,
  };
}
