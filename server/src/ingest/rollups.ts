import { sql } from "drizzle-orm";
import type { Executor } from "../db/client.js";

/** How far back each run looks again, so buffered readings a battery node sends late are folded in. */
const LOOKBACKS = ["24 hours", "31 days"] as const;

/**
 * 5-minute averages from the raw samples and hourly ones from those, for closed buckets only (design §3); every
 * run redoes the last day, so it's safe to repeat. Values that are only a quality (no number) don't count.
 */
export async function rollUp(
  db: Executor,
  now: Date,
  opts: { lookback?: (typeof LOOKBACKS)[number] } = {},
): Promise<{ m5: number; h1: number }> {
  const at = now.toISOString();
  const LOOKBACK = opts.lookback ?? LOOKBACKS[0];
  const m5 = (await db.execute(sql`
    INSERT INTO sample_5m (bucket, node_id, entity_id, avg, min, max, n)
    SELECT time_bucket('5 minutes', time) AS b, node_id, entity_id, avg(value), min(value), max(value), count(value)
    FROM sample
    WHERE value IS NOT NULL
      AND time >= time_bucket('5 minutes', ${at}::timestamptz - interval '${sql.raw(LOOKBACK)}')
      AND time < time_bucket('5 minutes', ${at}::timestamptz)
    GROUP BY b, node_id, entity_id
    ON CONFLICT (node_id, entity_id, bucket) DO UPDATE
      SET avg = excluded.avg, min = excluded.min, max = excluded.max, n = excluded.n
    RETURNING 1`)) as unknown as unknown[];
  const h1 = (await db.execute(sql`
    INSERT INTO sample_1h (bucket, node_id, entity_id, avg, min, max, n)
    SELECT time_bucket('1 hour', bucket) AS b, node_id, entity_id, sum(avg * n) / sum(n), min(min), max(max), sum(n)
    FROM sample_5m
    WHERE bucket >= time_bucket('1 hour', ${at}::timestamptz - interval '${sql.raw(LOOKBACK)}')
      AND bucket < time_bucket('1 hour', ${at}::timestamptz)
    GROUP BY b, node_id, entity_id
    ON CONFLICT (node_id, entity_id, bucket) DO UPDATE
      SET avg = excluded.avg, min = excluded.min, max = excluded.max, n = excluded.n
    RETURNING 1`)) as unknown as unknown[];
  return { m5: m5.length, h1: h1.length };
}
