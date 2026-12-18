import {
  addDays,
  EXT_STALE_DEFAULT_S,
  EXT_STALE_RANGE_S,
  type PlugView,
  parseLocalTime,
} from "@rhizel/shared";
import { sql } from "drizzle-orm";
import type { Executor } from "../db/client.js";

/** One equipment's plug-counted energy on one local day. */
export type MeteredDay = {
  kwh: number;
  /** Hours the plug's watts were known (held), merged over its readings. */
  hours: number;
  /** Hours of the day that count: the whole day, or today up to now. */
  length: number;
};
/** Equipment id → local day → its metered energy. Days with no known watts are absent. */
export type Metered = Map<string, Map<string, MeteredDay>>;

/** A watts average over a bucket (5 minutes or an hour) of one reading on one equipment. */
export type WattsBucket = {
  equipmentId: string;
  mappingId: string;
  /** Bucket start, ms. */
  t: number;
  /** Bucket width, ms. */
  width: number;
  watts: number;
  /** The device's stale time, ms (the default once the reading or device is gone). */
  staleMs: number;
};

const FIVE_MIN = 300_000;
const HOUR = 3_600_000;

/** Local midnight that starts `day`, cached (a time zone's midnight can move, so each day is asked). */
function midnights(tz: string): (day: string) => number {
  const cache = new Map<string, number>();
  return (day) => {
    let t = cache.get(day);
    if (t === undefined) {
      t = parseLocalTime(`${day}T00:00`, tz)!.getTime();
      cache.set(day, t);
    }
    return t;
  };
}

/**
 * The local day a time falls on. Making a formatter is far slower than using one (`todayIn` makes one a call, and a
 * year of 5-minute buckets is 105,000 calls: seconds on the event loop), so one formatter per walk, and a time inside
 * the day asked last needs no formatting at all.
 */
function dayOfFn(tz: string, midnight: (day: string) => number): (ms: number) => string {
  let fmt: Intl.DateTimeFormat;
  try {
    fmt = new Intl.DateTimeFormat("en-CA", { timeZone: tz });
  } catch {
    fmt = new Intl.DateTimeFormat("en-CA");
  }
  let last: { day: string; start: number; end: number } | null = null;
  return (ms) => {
    if (last && ms >= last.start && ms < last.end) return last.day;
    const day = fmt.format(new Date(ms));
    last = { day, start: midnight(day), end: midnight(addDays(day, 1)) };
    return day;
  };
}

/**
 * Energy per equipment per local day from watts averages (pure, for tests). Each bucket's average holds until the
 * next bucket of the same reading, for at most the device's stale time (never less than the bucket), never past
 * now; several readings on one equipment add up, and their held time is merged so it never counts twice.
 */
export function meteredFrom(buckets: WattsBucket[], tz: string, now: Date): Metered {
  const nowMs = now.getTime();
  const midnight = midnights(tz);
  const dayOf = dayOfFn(tz, midnight);
  const series = new Map<string, WattsBucket[]>();
  for (const b of buckets) {
    const k = `${b.equipmentId}|${b.mappingId}`;
    const list = series.get(k);
    if (list) list.push(b);
    else series.set(k, [b]);
  }
  const kwh = new Map<string, Map<string, number>>();
  const held = new Map<string, Map<string, [number, number][]>>();
  const add = <V>(m: Map<string, Map<string, V>>, eq: string, day: string, f: (v: V | undefined) => V) => {
    const days = m.get(eq) ?? new Map<string, V>();
    days.set(day, f(days.get(day)));
    m.set(eq, days);
  };
  for (const list of series.values()) {
    list.sort((a, b) => a.t - b.t);
    list.forEach((b, i) => {
      const next = list[i + 1]?.t ?? Number.POSITIVE_INFINITY;
      const end = Math.min(next, b.t + Math.max(b.staleMs, b.width), nowMs);
      // Split the held time over local days.
      let from = b.t;
      let day = dayOf(from);
      while (from < end) {
        const dayEnd = midnight(addDays(day, 1));
        const to = Math.min(end, dayEnd);
        if (to > from) {
          const span = to - from;
          add(kwh, b.equipmentId, day, (v) => (v ?? 0) + (b.watts * span) / HOUR / 1000);
          const piece: [number, number] = [from, to];
          add(held, b.equipmentId, day, (v) => {
            if (!v) return [piece];
            v.push(piece);
            return v;
          });
        }
        from = to;
        day = addDays(day, 1);
      }
    });
  }
  const out: Metered = new Map();
  for (const [eq, days] of kwh) {
    const byDay = new Map<string, MeteredDay>();
    for (const [day, k] of days) {
      const start = midnight(day);
      const length = (Math.min(midnight(addDays(day, 1)), Math.max(nowMs, start)) - start) / HOUR;
      byDay.set(day, { kwh: k, hours: merged(held.get(eq)!.get(day)!) / HOUR, length });
    }
    out.set(eq, byDay);
  }
  return out;
}

/** Total length of possibly overlapping intervals. */
function merged(spans: [number, number][]): number {
  const s = [...spans].sort((a, b) => a[0] - b[0]);
  let total = 0;
  let cur: [number, number] | null = null;
  for (const [a, b] of s) {
    if (cur && a <= cur[1]) cur[1] = Math.max(cur[1], b);
    else {
      if (cur) total += cur[1] - cur[0];
      cur = [a, b];
    }
  }
  return total + (cur ? cur[1] - cur[0] : 0);
}

type Row = { eq: string; m: string; t: string | Date; v: number };

/**
 * The watts readings of these equipment over local days `from`..`to`, per day: from the raw values in 5-minute
 * buckets while they are kept (30 days; they are also the only source for today), 5-minute averages up to a year,
 * hourly ones beyond. Values from up to the longest stale time before `from` are read so they can hold into it.
 */
export async function meteredEnergy(
  db: Executor,
  want: { id: string; from: string; to: string }[],
  tz: string,
  now: Date,
): Promise<Metered> {
  if (want.length === 0) return new Map();
  const bounds = want.flatMap((w) => [w.from, w.to]).sort();
  const from = bounds[0]!;
  const to = bounds[bounds.length - 1]!;
  const midnight = midnights(tz);
  const start = new Date(midnight(from) - EXT_STALE_RANGE_S[1] * 1000).toISOString();
  const end = new Date(Math.min(midnight(addDays(to, 1)), now.getTime())).toISOString();
  const ids = sql.join(
    want.map((w) => sql`${w.id}::uuid`),
    sql`, `,
  );
  const where = (col: string) =>
    sql`target_type = 'equipment' AND metric = 'watts' AND target_id IN (${ids})
        AND ${sql.raw(col)} >= ${start}::timestamptz AND ${sql.raw(col)} < ${end}::timestamptz`;
  const [raw, fine, hourly] = (await Promise.all([
    db.execute(sql`
      SELECT target_id AS eq, mapping_id AS m, time_bucket('5 minutes', time) AS t, avg(value) AS v
      FROM ext_sample WHERE ${where("time")} GROUP BY 1, 2, 3`),
    db.execute(sql`SELECT target_id AS eq, mapping_id AS m, bucket AS t, avg AS v FROM ext_sample_5m
      WHERE ${where("bucket")}`),
    db.execute(sql`SELECT target_id AS eq, mapping_id AS m, bucket AS t, avg AS v FROM ext_sample_1h
      WHERE ${where("bucket")}`),
  ])) as unknown as [Row[], Row[], Row[]];

  const mappingIds = [...new Set([...raw, ...fine, ...hourly].map((r) => r.m))];
  const stale = new Map<string, number>();
  if (mappingIds.length) {
    const rows = (await db.execute(sql`
      SELECT m.id, d.stale_after_s FROM ext_mapping m JOIN ext_device d ON d.id = m.device_id
      WHERE m.id IN (${sql.join(
        mappingIds.map((id) => sql`${id}::uuid`),
        sql`, `,
      )})`)) as unknown as { id: string; stale_after_s: number }[];
    for (const r of rows) stale.set(r.id, r.stale_after_s * 1000);
  }
  const staleOf = (m: string) => stale.get(m) ?? EXT_STALE_DEFAULT_S * 1000;

  // Raw buckets win over the 5-minute averages of the same bucket; an hour is used only where no 5-minute data is.
  const fiveMin = new Map<string, WattsBucket>();
  const key = (r: { eq: string; m: string }, t: number) => `${r.eq}|${r.m}|${t}`;
  for (const rows of [raw, fine])
    for (const r of rows) {
      const t = new Date(r.t).getTime();
      const k = key(r, t);
      if (!fiveMin.has(k))
        fiveMin.set(k, {
          equipmentId: r.eq,
          mappingId: r.m,
          t,
          width: FIVE_MIN,
          watts: Number(r.v),
          staleMs: staleOf(r.m),
        });
    }
  const hoursWithFine = new Set(
    [...fiveMin.values()].map((b) => key({ eq: b.equipmentId, m: b.mappingId }, b.t - (b.t % HOUR))),
  );
  const buckets = [...fiveMin.values()];
  for (const r of hourly) {
    const t = new Date(r.t).getTime();
    if (!hoursWithFine.has(key(r, t)))
      buckets.push({ equipmentId: r.eq, mappingId: r.m, t, width: HOUR, watts: Number(r.v), staleMs: staleOf(r.m) });
  }

  const all = meteredFrom(buckets, tz, now);
  // Only the asked days of each equipment.
  const out: Metered = new Map();
  for (const w of want) {
    const days = all.get(w.id);
    if (!days) continue;
    out.set(w.id, new Map([...days].filter(([d]) => d >= w.from && d <= w.to)));
  }
  return out;
}

/** Equipment with a watts reading placed on it now (the ones that may be counted by their plug). */
export async function wattsReadingOn(db: Executor, ids?: string[]): Promise<Set<string>> {
  if (ids && ids.length === 0) return new Set();
  const only = ids
    ? sql` AND target_id IN (${sql.join(
        ids.map((id) => sql`${id}::uuid`),
        sql`, `,
      )})`
    : sql``;
  const rows = (await db.execute(sql`
    SELECT DISTINCT target_id FROM ext_mapping WHERE target_type = 'equipment' AND metric = 'watts'${only}`)) as unknown as {
    target_id: string;
  }[];
  return new Set(rows.map((r) => r.target_id));
}

/**
 * The plug on each of these equipment: the newest watts and on/off its placed readings hold, from the newest of
 * them; `stale` when that device is off or quiet past its stale time. Equipment with no such reading is absent.
 */
export async function plugsFor(db: Executor, ids: string[], now: Date): Promise<Map<string, PlugView>> {
  if (ids.length === 0) return new Map();
  const rows = (await db.execute(sql`
    SELECT m.target_id, m.metric, m.last_value, m.last_at, d.name, d.enabled, d.stale_after_s
    FROM ext_mapping m JOIN ext_device d ON d.id = m.device_id
    WHERE m.target_type = 'equipment' AND m.metric IN ('watts', 'on') AND m.target_id IN (${sql.join(
      ids.map((id) => sql`${id}::uuid`),
      sql`, `,
    )})
    ORDER BY m.last_at DESC NULLS LAST, m.id`)) as unknown as {
    target_id: string;
    metric: "watts" | "on";
    last_value: number | null;
    last_at: string | Date | null;
    name: string;
    enabled: boolean;
    stale_after_s: number;
  }[];
  const out = new Map<string, PlugView>();
  for (const r of rows) {
    const at = r.last_at ? new Date(r.last_at) : null;
    let p = out.get(r.target_id);
    if (!p) {
      // The newest reading speaks for the plug's time, staleness and device.
      p = {
        watts: null,
        on: null,
        time: at?.toISOString() ?? null,
        stale: !r.enabled || !at || now.getTime() - at.getTime() > r.stale_after_s * 1000,
        device: r.name,
      };
      out.set(r.target_id, p);
    }
    if (r.last_value === null) continue;
    if (r.metric === "watts" && p.watts === null) p.watts = r.last_value;
    if (r.metric === "on" && p.on === null) p.on = r.last_value >= 0.5;
  }
  return out;
}
