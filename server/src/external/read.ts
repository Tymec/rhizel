import {
  type EnvMetric,
  type EnvReadingView,
  type EnvTarget,
  EXT_MESSAGES,
  EXT_METRIC_INFO,
  type ExtMetric,
} from "@rhizel/shared";
import { type SQL, sql } from "drizzle-orm";
import { clockNow } from "../clock.js";
import type { Executor } from "../db/client.js";
import { envSeries, latestEnv, latestEnvMany, latestLuxFor } from "../env/readings.js";
import { HttpError, NotFoundError } from "../errors.js";

type Ref = { type: EnvTarget; id: string };

/** A device's newest value on a target. `stale`: its device is off, gone or quiet past its `stale_after_s`. */
export type DeviceLatest = Ref & {
  value: number;
  time: Date;
  stale: boolean;
  deviceName: string | null;
  mappingId: string;
};

/** The newest value, hand or device: whichever is newer (a hand reading on a tie). */
export type EnvLatest = {
  value: number;
  time: string;
  source: "hand" | "device";
  /** Device values only. */
  stale?: boolean;
  device_name?: string | null;
};

const refsWhere = (refs: Ref[]): SQL =>
  sql.join(
    refs.map((r) => sql`(s.target_type = ${r.type} AND s.target_id = ${r.id}::uuid)`),
    sql` OR `,
  );

/**
 * The newest stored device value of each target (those that have one), over the values kept (30 days). A value
 * stays with the place it was stored under: a moved reading's old values still answer for the old place.
 */
export async function latestDeviceFor(
  db: Executor,
  refs: Ref[],
  metric: ExtMetric,
  now = clockNow(),
): Promise<DeviceLatest[]> {
  if (refs.length === 0) return [];
  const rows = (await db.execute(sql`
    SELECT DISTINCT ON (s.target_type, s.target_id)
      s.target_type, s.target_id, s.value, s.time, s.mapping_id, d.name, d.enabled, d.stale_after_s
    FROM ext_sample s
    LEFT JOIN ext_mapping m ON m.id = s.mapping_id
    LEFT JOIN ext_device d ON d.id = m.device_id
    WHERE s.metric = ${metric} AND (${refsWhere(refs)})
    ORDER BY s.target_type, s.target_id, s.time DESC, s.mapping_id`)) as unknown as {
    target_type: EnvTarget;
    target_id: string;
    value: number;
    time: string | Date;
    mapping_id: string;
    name: string | null;
    enabled: boolean | null;
    stale_after_s: number | null;
  }[];
  return rows.map((r) => {
    const time = new Date(r.time);
    return {
      type: r.target_type,
      id: r.target_id,
      value: r.value,
      time,
      stale: !r.enabled || r.stale_after_s === null || now.getTime() - time.getTime() > r.stale_after_s * 1000,
      deviceName: r.name,
      mappingId: r.mapping_id,
    };
  });
}

const fromDevice = (d: DeviceLatest): EnvLatest => ({
  value: d.value,
  time: d.time.toISOString(),
  source: "device",
  stale: d.stale,
  device_name: d.deviceName,
});
const newer = (hand: { value: number; time: string } | null | undefined, d: DeviceLatest | undefined) =>
  d && (!hand || d.time.getTime() > Date.parse(hand.time))
    ? fromDevice(d)
    : hand
      ? { ...hand, source: "hand" as const }
      : null;
const isHand = (m: ExtMetric): m is EnvMetric => m === "lux" || m === "probe_c";

/** `latestEnv` with device values: the newest of both. */
export async function latestEnvAny(
  db: Executor,
  t: Ref,
  metric: ExtMetric,
  now = clockNow(),
): Promise<EnvLatest | null> {
  const hand = isHand(metric) ? await latestEnv(db, t, metric) : null;
  const [d] = await latestDeviceFor(db, [t], metric, now);
  return newer(hand, d);
}

/** `latestEnvMany` with device values. */
export async function latestEnvManyAny(
  db: Executor,
  type: EnvTarget,
  ids: string[],
  metric: ExtMetric,
  now = clockNow(),
): Promise<Map<string, EnvLatest>> {
  if (ids.length === 0) return new Map();
  const hand = isHand(metric) ? await latestEnvMany(db, type, ids, metric) : new Map();
  const dev = new Map(
    (
      await latestDeviceFor(
        db,
        ids.map((id) => ({ type, id })),
        metric,
        now,
      )
    ).map((d) => [d.id, d]),
  );
  const out = new Map<string, EnvLatest>();
  for (const id of new Set([...hand.keys(), ...dev.keys()])) {
    const v = newer(hand.get(id), dev.get(id));
    if (v) out.set(id, v);
  }
  return out;
}

/** `latestLuxFor` with device values: per target the newer of its hand reading and its device value. */
export async function latestLuxForAny(db: Executor, targets: Ref[], now = clockNow()): Promise<EnvReadingView[]> {
  if (targets.length === 0) return [];
  const hand = new Map((await latestLuxFor(db, targets)).map((r) => [`${r.target_type}:${r.target_id}`, r]));
  const out = new Map<string, EnvReadingView>();
  for (const [k, r] of hand) out.set(k, { ...r, source: "hand" });
  for (const d of await latestDeviceFor(db, targets, "lux", now)) {
    const k = `${d.type}:${d.id}`;
    const h = hand.get(k);
    if (h && Date.parse(h.time) >= d.time.getTime()) continue;
    out.set(k, {
      id: d.mappingId,
      target_type: d.type,
      target_id: d.id,
      metric: "lux",
      value: d.value,
      time: d.time.toISOString(),
      note: null,
      lights: [],
      source: "device",
      stale: d.stale,
      device_name: d.deviceName,
    });
  }
  return [...out.values()].sort((a, b) => b.time.localeCompare(a.time));
}

export type EnvPoint = {
  time: string;
  value: number;
  source: "hand" | "device";
  /** Hand readings: the reading's id. */
  id?: string;
  /** Device averages over 5 minutes or an hour. */
  min?: number;
  max?: number;
};

const DAY = 86_400_000;

/**
 * Hand readings and device values over a range, oldest first, each marked with its source. Device values are raw up
 * to a day, 5-minute averages up to 30 days, hourly ones beyond.
 */
export async function envSeriesAny(
  db: Executor,
  t: Ref,
  metric: ExtMetric,
  range: { from: Date; to: Date },
): Promise<EnvPoint[]> {
  const hand: EnvPoint[] = isHand(metric)
    ? (await envSeries(db, t, metric, range)).map((r) => ({ ...r, source: "hand" as const }))
    : [];
  const span = range.to.getTime() - range.from.getTime();
  const from = range.from.toISOString();
  const to = range.to.toISOString();
  const where = sql`target_type = ${t.type} AND target_id = ${t.id}::uuid AND metric = ${metric}`;
  const rows = (span <= DAY
    ? await db.execute(sql`
          SELECT time AS t, value AS v, NULL::float8 AS lo, NULL::float8 AS hi FROM ext_sample
          WHERE ${where} AND time >= ${from}::timestamptz AND time <= ${to}::timestamptz ORDER BY time`)
    : await db.execute(sql`
          SELECT bucket AS t, sum(avg * n) / sum(n) AS v, min(min) AS lo, max(max) AS hi
          FROM ${sql.raw(span <= 30 * DAY ? "ext_sample_5m" : "ext_sample_1h")}
          WHERE ${where} AND bucket >= ${from}::timestamptz AND bucket <= ${to}::timestamptz
          GROUP BY bucket ORDER BY bucket`)) as unknown as {
    t: string | Date;
    v: number;
    lo: number | null;
    hi: number | null;
  }[];
  const device: EnvPoint[] = rows.map((r) => ({
    time: new Date(r.t).toISOString(),
    value: Number(r.v),
    source: "device",
    ...(r.lo !== null && { min: Number(r.lo), max: Number(r.hi) }),
  }));
  return [...hand, ...device].sort((a, b) => a.time.localeCompare(b.time));
}

/** Device values a target holds, for the delete question. */
export async function countDeviceValues(db: Executor, type: EnvTarget, ids: string[]): Promise<Map<string, number>> {
  if (ids.length === 0) return new Map();
  const rows = (await db.execute(sql`
    SELECT target_id, count(*)::int AS n FROM ext_sample
    WHERE target_type = ${type} AND target_id IN (${sql.join(
      ids.map((id) => sql`${id}::uuid`),
      sql`, `,
    )})
    GROUP BY target_id`)) as unknown as { target_id: string; n: number }[];
  return new Map(rows.map((r) => [r.target_id, r.n]));
}

/**
 * A target is being deleted: its readings are unplaced first (waiting for a value write in flight, which locks them),
 * then its device values and averages go.
 */
export async function removeDeviceValues(tx: Executor, type: EnvTarget, ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const list = sql.join(
    ids.map((id) => sql`${id}::uuid`),
    sql`, `,
  );
  await tx.execute(sql`
    UPDATE ext_mapping SET target_type = NULL, target_id = NULL WHERE target_type = ${type} AND target_id IN (${list})`);
  for (const table of ["ext_sample", "ext_sample_5m", "ext_sample_1h"])
    await tx.execute(sql`DELETE FROM ${sql.raw(table)} WHERE target_type = ${type} AND target_id IN (${list})`);
}

const SERIES_MS = { "24h": DAY, "7d": 7 * DAY, "30d": 30 * DAY, "1y": 365 * DAY } as const;

/** A place's or equipment's metric over a preset range (the API's env-series and the assistant's get_series). */
export async function envSeriesFor(
  db: Executor,
  q: { target_type: EnvTarget; target_id: string; metric: ExtMetric; range: keyof typeof SERIES_MS },
  now: Date,
): Promise<{ metric: ExtMetric; unit: string; points: EnvPoint[] }> {
  if (!(EXT_METRIC_INFO[q.metric].targets as readonly string[]).includes(q.target_type))
    throw new HttpError(400, "invalid_input", EXT_MESSAGES.pairing(q.metric));
  const rows = (await db.execute(
    sql`SELECT 1 FROM ${sql.identifier(q.target_type)} WHERE id = ${q.target_id}::uuid`,
  )) as unknown as unknown[];
  if (!rows.length) throw new NotFoundError("No such place or equipment");
  const points = await envSeriesAny(db, { type: q.target_type, id: q.target_id }, q.metric, {
    from: new Date(now.getTime() - SERIES_MS[q.range]),
    to: now,
  });
  return { metric: q.metric, unit: EXT_METRIC_INFO[q.metric].unit, points };
}
