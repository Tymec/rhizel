import { inArray, sql } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { node, sample } from "../db/schema.js";

export type SampleRow = typeof sample.$inferInsert;

/**
 * Batches node values: written every second or at 500 rows. Bounded: past `max` rows (the database is down) the
 * oldest are dropped and counted, so a flood can't eat the server's memory. A re-sent reading (same node, entity
 * and time) is kept once. A reading whose node is gone by the time it is written (a simulator removed while its last
 * values were still buffered) is dropped: the write holds its nodes, so it can't land after a removal deleted the rest.
 */
export class SampleWriter {
  private rows: SampleRow[] = [];
  private timer: NodeJS.Timeout | undefined;
  private writing: Promise<void> = Promise.resolve();
  dropped = 0;

  constructor(
    private readonly db: Db,
    private readonly opts: {
      flushMs?: number;
      batch?: number;
      max?: number;
      onError?: (err: unknown) => void;
      /** Called with each batch once it is in the database (the event bus, M5a). */
      onWritten?: (rows: SampleRow[]) => void;
    } = {},
  ) {}

  add(row: SampleRow): void {
    this.rows.push(row);
    const max = this.opts.max ?? 50_000;
    if (this.rows.length > max) {
      this.dropped += this.rows.length - max;
      this.rows.splice(0, this.rows.length - max);
    }
    if (this.rows.length >= (this.opts.batch ?? 500)) void this.flush();
    else this.timer ??= setTimeout(() => void this.flush(), this.opts.flushMs ?? 1000);
  }

  /** Writes what's buffered; resolves once it (and any write before it) is in the database. */
  flush(): Promise<void> {
    clearTimeout(this.timer);
    this.timer = undefined;
    const batch = this.rows;
    this.rows = [];
    this.writing = this.writing.then(async () => {
      if (!batch.length) return;
      let written: SampleRow[];
      try {
        written = await this.db.transaction(async (tx) => {
          // The sample table before the node table, the order a restore's TRUNCATE takes them in: the other order
          // deadlocks with it. ROW EXCLUSIVE is what the insert takes anyway; ONLY: the hypertable, not its chunks.
          await tx.execute(sql`LOCK TABLE ONLY sample IN ROW EXCLUSIVE MODE`);
          // KEY SHARE: a node's removal (FOR UPDATE, then delete) waits for this write, or this one for it.
          const ids = [...new Set(batch.map((r) => r.nodeId))];
          const live = new Set(
            (await tx.select({ id: node.id }).from(node).where(inArray(node.id, ids)).for("key share")).map(
              (r) => r.id,
            ),
          );
          const rows = batch.filter((r) => live.has(r.nodeId));
          if (rows.length) await tx.insert(sample).values(rows).onConflictDoNothing();
          return rows;
        });
      } catch (err) {
        // Put them back (bounded by add's cap) and try again later.
        this.rows.unshift(...batch);
        this.opts.onError?.(err);
        this.timer ??= setTimeout(() => void this.flush(), 5000);
        return;
      }
      if (!written.length) return;
      try {
        this.opts.onWritten?.(written);
      } catch (err) {
        this.opts.onError?.(err);
      }
    });
    return this.writing;
  }

  async close(): Promise<void> {
    await this.flush();
    clearTimeout(this.timer);
  }
}
