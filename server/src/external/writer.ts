import { EXT_PAYLOAD_KEEP_BYTES } from "@rhizel/shared";
import { sql } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { extDevice, extMapping, extSample } from "../db/schema.js";
import type { HeldValue } from "./throttle.js";

export type ExtWritten = HeldValue;

export type ExtWriterOptions = {
  flushMs?: number;
  batch?: number;
  max?: number;
  /** How often a device's newest message and last-heard time are written (at most). */
  touchMs?: number;
  /** How often a device's bad-message count and last error are written (at most). */
  errorMs?: number;
  onError?: (err: unknown) => void;
  /** Each value once it is in the database (the bus's `ext_value`). */
  onWritten?: (rows: ExtWritten[]) => void;
  now?: () => number;
};

type Touch = { payload: string; at: Date | null };
type Bad = { n: number; error: string; at: Date };

/** At most `max` bytes of UTF-8, never cutting a character in half. */
export function cutBytes(s: string, max: number): string {
  if (Buffer.byteLength(s) <= max) return s;
  let out = Buffer.from(s).subarray(0, max).toString("utf8");
  // A cut multi-byte character decodes as U+FFFD at the end.
  while (out.endsWith("�")) out = out.slice(0, -1);
  return out;
}

/**
 * External values, batched like node samples (every second or at 500 rows; bounded at 50,000, the oldest dropped
 * and counted past that). A value is stored only if its reading still exists, is placed and its device is on; it is
 * stored under the reading's target as it is at write time. Each reading's last value goes with the batch.
 * Devices' newest message and last-heard time are written at most every 10 s, their bad-message counts at most once
 * a minute.
 */
export class ExtSampleWriter {
  private rows: HeldValue[] = [];
  private timer: NodeJS.Timeout | undefined;
  private writing: Promise<void> = Promise.resolve();
  private touches = new Map<string, Touch>();
  private bads = new Map<string, Bad>();
  private badWrittenAt = new Map<string, number>();
  private deviceTimer: NodeJS.Timeout | undefined;
  private lastDeviceWrite = Number.NEGATIVE_INFINITY;
  private readonly now: () => number;
  dropped = 0;

  constructor(
    private readonly db: Db,
    private readonly opts: ExtWriterOptions = {},
  ) {
    this.now = opts.now ?? Date.now;
  }

  add(row: HeldValue): void {
    this.rows.push(row);
    const max = this.opts.max ?? 50_000;
    if (this.rows.length > max) {
      this.dropped += this.rows.length - max;
      this.rows.splice(0, this.rows.length - max);
    }
    if (this.rows.length >= (this.opts.batch ?? 500)) void this.flush();
    else this.timer ??= setTimeout(() => void this.flush(), this.opts.flushMs ?? 1000);
  }

  /** A message came in: its text for the test view; `at` is null for a retained one (it doesn't make it fresh). */
  touch(deviceId: string, payload: string, at: Date | null): void {
    const prev = this.touches.get(deviceId);
    this.touches.set(deviceId, {
      payload: cutBytes(payload, EXT_PAYLOAD_KEEP_BYTES),
      at: at ?? prev?.at ?? null,
    });
    this.scheduleDevices();
  }

  /** A message or a value refused: counted on its device with the newest reason. */
  bad(deviceId: string, error: string, at: Date): void {
    const b = this.bads.get(deviceId);
    this.bads.set(deviceId, { n: (b?.n ?? 0) + 1, error, at });
    this.scheduleDevices();
  }

  private scheduleDevices(): void {
    if (this.deviceTimer) return;
    const wait = Math.max(0, this.lastDeviceWrite + (this.opts.touchMs ?? 10_000) - this.now());
    this.deviceTimer = setTimeout(() => void this.flushDevices(), wait);
    this.deviceTimer.unref?.();
  }

  /** Writes devices' pending state; `all` also writes bad counts held back by the once-a-minute rule. */
  flushDevices(all = false): Promise<void> {
    clearTimeout(this.deviceTimer);
    this.deviceTimer = undefined;
    const t = this.now();
    this.lastDeviceWrite = t;
    const touches = this.touches;
    this.touches = new Map();
    const bads: [string, Bad][] = [];
    for (const [id, b] of this.bads) {
      if (all || t - (this.badWrittenAt.get(id) ?? Number.NEGATIVE_INFINITY) >= (this.opts.errorMs ?? 60_000)) {
        bads.push([id, b]);
        this.bads.delete(id);
        this.badWrittenAt.set(id, t);
      }
    }
    if (this.bads.size) this.scheduleDevices();
    this.writing = this.writing.then(async () => {
      if (!touches.size && !bads.length) return;
      try {
        await this.db.transaction(async (tx) => {
          for (const [id, x] of touches)
            await tx
              .update(extDevice)
              .set({
                lastPayload: x.payload,
                ...(x.at && { lastAt: sql`greatest(${extDevice.lastAt}, ${x.at.toISOString()}::timestamptz)` }),
              })
              .where(sql`${extDevice.id} = ${id}`);
          for (const [id, b] of bads)
            await tx
              .update(extDevice)
              .set({ badCount: sql`${extDevice.badCount} + ${b.n}`, lastError: b.error, lastErrorAt: b.at })
              .where(sql`${extDevice.id} = ${id}`);
        });
      } catch (err) {
        this.opts.onError?.(err);
      }
    });
    return this.writing;
  }

  /** Writes the buffered values; resolves once they (and any write before them) are in the database. */
  flush(): Promise<void> {
    clearTimeout(this.timer);
    this.timer = undefined;
    const batch = this.rows;
    this.rows = [];
    this.writing = this.writing.then(async () => {
      if (!batch.length) return;
      let written: HeldValue[];
      try {
        written = await this.db.transaction(async (tx) => {
          // As the node writer: the sample table first (a restore truncates in that order), ONLY the hypertable.
          // The readings are then locked as for an update (they are updated below): a reading moved or unplaced, or
          // its target deleted, in a transaction running now is read after that commits, so no value lands on a
          // place it no longer reads (or one that is gone).
          await tx.execute(sql`LOCK TABLE ONLY ext_sample IN ROW EXCLUSIVE MODE`);
          const ids = [...new Set(batch.map((r) => r.mappingId))];
          const live = new Map(
            (
              (await tx.execute(sql`
                SELECT m.id, m.target_type, m.target_id FROM ext_mapping m JOIN ext_device d ON d.id = m.device_id
                WHERE m.id IN ${sql`(${sql.join(
                  ids.map((id) => sql`${id}::uuid`),
                  sql`, `,
                )})`} AND d.enabled AND m.target_type IS NOT NULL
                ORDER BY m.id FOR NO KEY UPDATE OF m`)) as unknown as {
                id: string;
                target_type: string;
                target_id: string;
              }[]
            ).map((m) => [m.id, m]),
          );
          const rows: HeldValue[] = [];
          for (const r of batch) {
            const m = live.get(r.mappingId);
            if (m) rows.push({ ...r, targetType: m.target_type, targetId: m.target_id });
          }
          if (!rows.length) return [];
          await tx
            .insert(extSample)
            .values(
              rows.map((r) => ({
                time: r.at,
                mappingId: r.mappingId,
                targetType: r.targetType,
                targetId: r.targetId,
                metric: r.metric,
                value: r.value,
              })),
            )
            .onConflictDoNothing();
          const newest = new Map<string, HeldValue>();
          for (const r of rows) {
            const n = newest.get(r.mappingId);
            if (!n || r.at >= n.at) newest.set(r.mappingId, r);
          }
          for (const r of newest.values())
            await tx
              .update(extMapping)
              .set({ lastValue: r.value, lastAt: r.at })
              .where(
                sql`${extMapping.id} = ${r.mappingId} AND (${extMapping.lastAt} IS NULL OR ${extMapping.lastAt} <= ${r.at.toISOString()}::timestamptz)`,
              );
          return rows;
        });
      } catch (err) {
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
    await this.flushDevices(true);
    clearTimeout(this.timer);
    clearTimeout(this.deviceTimer);
  }
}
