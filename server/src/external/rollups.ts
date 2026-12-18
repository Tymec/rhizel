import { sql } from "drizzle-orm";
import type { Executor } from "../db/client.js";

/**
 * 5-minute and hourly averages of external values (MQ), as `rollUp` does for node values: closed buckets only, every
 * run redoes the lookback, so it's safe to repeat. Grouped by reading and by the target each value was stored
 * under (a moved reading keeps its old values with the old place). Kept apart from the node rollup so nothing that
 * node code reaches imports it (06 WS-DET-10).
 */
export async function rollUpExternal(
  db: Executor,
  now: Date,
  opts: { lookback?: "24 hours" | "31 days" } = {},
): Promise<{ m5: number; h1: number }> {
  const at = now.toISOString();
  const LOOKBACK = opts.lookback ?? "24 hours";
  const m5 = (await db.execute(sql`
    INSERT INTO ext_sample_5m (bucket, mapping_id, target_type, target_id, metric, avg, min, max, n)
    SELECT time_bucket('5 minutes', time) AS b, mapping_id, target_type, target_id, metric,
      avg(value), min(value), max(value), count(*)
    FROM ext_sample
    WHERE time >= time_bucket('5 minutes', ${at}::timestamptz - interval '${sql.raw(LOOKBACK)}')
      AND time < time_bucket('5 minutes', ${at}::timestamptz)
    GROUP BY b, mapping_id, target_type, target_id, metric
    ON CONFLICT (mapping_id, target_type, target_id, metric, bucket) DO UPDATE
      SET avg = excluded.avg, min = excluded.min, max = excluded.max, n = excluded.n
    RETURNING 1`)) as unknown as unknown[];
  const h1 = (await db.execute(sql`
    INSERT INTO ext_sample_1h (bucket, mapping_id, target_type, target_id, metric, avg, min, max, n)
    SELECT time_bucket('1 hour', bucket) AS b, mapping_id, target_type, target_id, metric,
      sum(avg * n) / sum(n), min(min), max(max), sum(n)
    FROM ext_sample_5m
    WHERE bucket >= time_bucket('1 hour', ${at}::timestamptz - interval '${sql.raw(LOOKBACK)}')
      AND bucket < time_bucket('1 hour', ${at}::timestamptz)
    GROUP BY b, mapping_id, target_type, target_id, metric
    ON CONFLICT (mapping_id, target_type, target_id, metric, bucket) DO UPDATE
      SET avg = excluded.avg, min = excluded.min, max = excluded.max, n = excluded.n
    RETURNING 1`)) as unknown as unknown[];
  return { m5: m5.length, h1: h1.length };
}
