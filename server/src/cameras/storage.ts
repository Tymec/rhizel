import { mkdir, statfs } from "node:fs/promises";
import {
  CAMERA_DISK_FLOOR_BYTES,
  CAMERA_SPACE_ACTIONS,
  type CameraSpace,
  type CameraSpaceAction,
  type CameraSpaceView,
  type CameraStorageAction,
  type CameraStorageState,
  type CameraStorageView,
  inQuietHours,
  isAway,
  localClock,
  type Message,
  type Settings,
} from "@rhizel/shared";
import { and, asc, count, desc, eq, sum } from "drizzle-orm";
import { record } from "../activity/record.js";
import { type BackupLock, BUSY_MESSAGE } from "../backup/lock.js";
import { clockNow } from "../clock.js";
import type { Config } from "../config.js";
import type { Db, Executor, Tx } from "../db/client.js";
import { camera, cameraStill, equipment, notifyLog, setting } from "../db/schema.js";
import { ConflictError } from "../errors.js";
import { dispatch } from "../notify/dispatch.js";
import { getSettings } from "../settings/service.js";
import type { Cameras } from "./service.js";
import { freeStills, spaceOf, sweepFiles, thinStills, usedBytes } from "./stills.js";

const MB = 1024 * 1024;
type Reason = CameraStorageState["reason"];
export type Disk = { free: number; total: number };
/** What is kept over a restart. `need`: the size of the picture that didn't fit. */
type Stored = CameraStorageState & { need: number };
/** Kept beside the settings, but not one: in no backup or export. */
const STATE_KEY = "camera_storage_state";

/** Room there must be again before reaching the limit is told once more, so sitting at it doesn't repeat it. */
const CLEAR_USED = 0.95;
const CLEAR_DISK = CAMERA_DISK_FLOOR_BYTES * 1.1;

type Judged = {
  used: number;
  limit: number;
  action: CameraStorageAction;
  disk: Disk | null;
  before: Stored | null;
  /** The picture about to be stored. */
  need?: number | undefined;
};
/** Whether storage is full now. A disk that can't be read stops nothing. */
export function judge({ used, limit, action, disk, before, need }: Judged): Omit<Stored, "since"> | null {
  if (disk && disk.free < CAMERA_DISK_FLOOR_BYTES) return { reason: "disk", stopped: true, need: 0 };
  const stopped = action === "stop";
  const last = before?.reason === "limit" ? before : null;
  const size = need ?? last?.need ?? 0;
  if (used >= limit || used + size > limit) return { reason: "limit", stopped, need: size };
  // Going on at the limit, it counts as left only once there is clearly room.
  if (last && !last.stopped && !stopped && used > limit * CLEAR_USED) return { reason: "limit", stopped, need: 0 };
  return null;
}

const noticeKey = (reason: Reason) => `camera-storage-${reason}`;
const WORDS: Record<"disk" | CameraStorageAction, { title: string; body: string }> = {
  stop: {
    title: "Camera storage is full",
    body: "No new timelapse pictures until there is room. Nothing was deleted.",
  },
  delete_oldest: {
    title: "Camera storage is full",
    body: "The oldest timelapse pictures now make room for new ones.",
  },
  warn: { title: "Camera storage is over its limit", body: "New timelapse pictures are still taken." },
  disk: { title: "The server's disk is nearly full", body: "No new timelapse pictures until 2 GB is free." },
};
const notice = (reason: Reason, action: CameraStorageAction): Message => ({
  ...WORDS[reason === "disk" ? "disk" : action],
  url: "/settings/data#camera-storage",
  level: "warning",
  tag: "camera-storage",
  topic: "warnings",
});

/** The disk the photos are on. */
export const photosDisk = (dir: string) => async (): Promise<Disk | null> => {
  try {
    await mkdir(dir, { recursive: true });
    const d = await statfs(dir);
    return { free: d.bavail * d.bsize, total: d.blocks * d.bsize };
  } catch {
    return null;
  }
};

export type StorageDeps = {
  db: Db;
  config: Config;
  cameras: Cameras;
  lock: BackupLock;
  /** Free and total bytes where the photos are; tests bring their own. */
  disk?: (() => Promise<Disk | null>) | undefined;
  /** Sends the notice; dispatch to every channel by default. */
  notify?: ((m: Message) => Promise<unknown>) | undefined;
};

/**
 * The space all timelapses take together: its limit, the disk's, what happens at them, and every deletion of
 * timelapse pictures but a deleted camera's. Photos saved from cameras are ordinary photos: not counted, never touched.
 */
export class CameraStorage {
  private readonly disk: () => Promise<Disk | null>;
  private readonly notify: (m: Message) => Promise<unknown>;
  private last: Promise<unknown> = Promise.resolve();

  constructor(private readonly deps: StorageDeps) {
    this.disk = deps.disk ?? photosDisk(deps.config.photoDir);
    this.notify = deps.notify ?? ((m) => dispatch(deps.db, deps.config, m));
  }

  /** One at a time: storing, thinning, freeing and sweeping. Not to be nested. */
  exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.last.then(fn);
    this.last = run.catch(() => undefined);
    return run;
  }

  // ------------------------------------------------------------------------------------------ full or not

  private async stored(ex: Executor): Promise<Stored | null> {
    const [row] = await ex.select().from(setting).where(eq(setting.key, STATE_KEY));
    return (row?.value as Stored | null | undefined) ?? null;
  }

  private async measure(before: Stored | null, need?: number) {
    const { db, config } = this.deps;
    const [s, used, disk, [taking]] = await Promise.all([
      getSettings(db, config),
      usedBytes(db),
      this.disk(),
      db
        .select({ id: camera.equipmentId })
        .from(camera)
        .innerJoin(equipment, eq(equipment.id, camera.equipmentId))
        .where(and(eq(camera.timelapse, true), eq(equipment.status, "active")))
        .limit(1),
    ]);
    const limit = s.camera_storage_mb * MB;
    const action = s.camera_storage_full;
    const now = taking ? judge({ used, limit, action, disk, before, need }) : null;
    return { limit, action, used, disk, now };
  }

  /** `since` stays while the reason does, but starts over when it is only now that taking stops. */
  private since(now: Omit<Stored, "since">, before: Stored | null, at: Date): Stored {
    const same = before?.reason === now.reason && (before.stopped || !now.stopped);
    return { ...now, since: same ? before.since : at.toISOString() };
  }

  /**
   * Looks at the space, with `need` for a picture about to be stored, and keeps the answer. Reaching a limit writes
   * its notice down once, for `flush`; it is written again only after there was clearly room, or after `freed`.
   * Within `exclusive`.
   */
  async check(at: Date, { need, freed = false }: { need?: number; freed?: boolean } = {}) {
    const { db } = this.deps;
    const before = await this.stored(db);
    const m = await this.measure(before, need);
    const state = m.now && this.since(m.now, before, at);
    await db.transaction(async (tx) => {
      if (JSON.stringify(state) !== JSON.stringify(before)) {
        if (!state) await tx.delete(setting).where(eq(setting.key, STATE_KEY));
        else
          await tx
            .insert(setting)
            .values({ key: STATE_KEY, value: state })
            .onConflictDoUpdate({ target: setting.key, set: { value: state } });
      }
      const clear: Record<Reason, boolean> = {
        limit: m.used <= m.limit * CLEAR_USED,
        disk: !!m.disk && m.disk.free >= CLEAR_DISK,
      };
      for (const reason of ["limit", "disk"] as const) {
        const key = eq(notifyLog.key, noticeKey(reason));
        if (state?.reason === reason)
          await tx
            .insert(notifyLog)
            .values({ key: noticeKey(reason), state: "held", updatedAt: at, detail: notice(reason, m.action) })
            .onConflictDoNothing();
        // Over before it was told: nothing to tell.
        else if (clear[reason] || freed) await tx.delete(notifyLog).where(key);
        else await tx.delete(notifyLog).where(and(key, eq(notifyLog.state, "held")));
      }
    });
    return { ...m, state };
  }

  /** Sends what `check` wrote down, outside quiet hours and when the grower isn't away. */
  async flush(at: Date): Promise<void> {
    const { db, config } = this.deps;
    for (const reason of ["limit", "disk"] as const) {
      const held = and(eq(notifyLog.key, noticeKey(reason)), eq(notifyLog.state, "held"));
      const [log] = await db.select().from(notifyLog).where(held);
      if (!log) continue;
      const s: Settings = await getSettings(db, config);
      const { date, time } = localClock(at, s.timezone);
      if (inQuietHours(time, s.quiet_hours) || isAway(s.away, date)) return;
      // Settled before the send, so a send that throws isn't repeated every minute.
      const settled = await db.update(notifyLog).set({ state: "sent", updatedAt: at }).where(held).returning();
      if (settled.length) await this.notify(notice(reason, s.camera_storage_full));
    }
  }

  /** The state as it is now, for the app; nothing is kept or sent. */
  async state(at = clockNow()): Promise<CameraStorageState | null> {
    const before = await this.stored(this.deps.db);
    return this.publicState((await this.measure(before)).now, before, at);
  }
  private publicState(now: Omit<Stored, "since"> | null, before: Stored | null, at: Date): CameraStorageState | null {
    if (!now) return null;
    const { reason, since, stopped } = this.since(now, before, at);
    return { reason, since, stopped };
  }

  async view(at = clockNow()): Promise<CameraStorageView> {
    const { db } = this.deps;
    const before = await this.stored(db);
    const m = await this.measure(before);
    const bytes = sum(cameraStill.bytes);
    const rows = await db
      .select({ id: equipment.id, name: equipment.name, status: equipment.status, n: count(), bytes })
      .from(cameraStill)
      .innerJoin(equipment, eq(equipment.id, cameraStill.equipmentId))
      .groupBy(equipment.id)
      .orderBy(desc(bytes), asc(equipment.name));
    const cameras = rows.map((r) => ({
      equipment_id: r.id,
      name: r.name,
      active: r.status === "active",
      pictures: r.n,
      bytes: Number(r.bytes ?? 0),
    }));
    return {
      limit_bytes: m.limit,
      at_limit: m.action,
      // From the same answer as the cameras', so they add up.
      used_bytes: cameras.reduce((all, c) => all + c.bytes, 0),
      pictures: cameras.reduce((all, c) => all + c.pictures, 0),
      cameras,
      disk: m.disk && { free_bytes: m.disk.free, total_bytes: m.disk.total },
      disk_floor_bytes: CAMERA_DISK_FLOOR_BYTES,
      state: this.publicState(m.now, before, at),
    };
  }

  // ------------------------------------------------------------------------------------------ deleting

  /** Removes the files whose rows are gone, or never came. Off while a backup or restore runs. */
  sweep(): Promise<void> {
    const { db, config, lock } = this.deps;
    return this.exclusive(() => sweepFiles(db, config.photoDir, () => lock.enterDelete()));
  }

  /** Deletes rows in a transaction, never during a backup or restore: null then. `sweep` takes their files. */
  async deleting<T>(fn: (tx: Tx) => Promise<T>): Promise<T | null> {
    const done = this.deps.lock.enterDelete();
    if (!done) return null;
    try {
      return await this.deps.db.transaction(fn);
    } finally {
      done();
    }
  }

  /** The daily thinning. False while a backup or restore runs. */
  thin(tz: string, today: string): Promise<boolean> {
    return this.exclusive(async () => (await this.deleting((tx) => thinStills(tx, tz, today))) !== null);
  }

  /** What each way of freeing up space would free of a camera's timelapse now. */
  async space(id: string, at = clockNow()): Promise<CameraSpaceView> {
    const { db, config, cameras } = this.deps;
    await cameras.equipmentRow(db, id);
    const { timezone } = await getSettings(db, config);
    const today = localClock(at, timezone).date;
    const found = await Promise.all(CAMERA_SPACE_ACTIONS.map((a) => spaceOf(db, id, a, timezone, today)));
    const frees = Object.fromEntries(CAMERA_SPACE_ACTIONS.map((a, i) => [a, found[i]!])) as CameraSpaceView["frees"];
    return { ...frees.all, frees };
  }

  /** Frees up space of one camera's timelapse and says how much. Photos saved from it stay. */
  async free(id: string, action: CameraSpaceAction, at = clockNow()): Promise<CameraSpace> {
    const { db, config, cameras, lock } = this.deps;
    await cameras.equipmentRow(db, id);
    const { timezone } = await getSettings(db, config);
    const freed = await this.exclusive(async () => {
      const freed = await this.deleting(async (tx) => {
        const [device] = await tx.select().from(equipment).where(eq(equipment.id, id)).for("share");
        if (!device) return { pictures: 0, bytes: 0 };
        const freed = await freeStills(tx, id, action, timezone, localClock(at, timezone).date);
        if (freed.pictures)
          await record(tx, {
            action: "equipment.free_space",
            target: { type: "equipment", id, label: device.name },
            placeId: device.locationId,
            data: { action, ...freed },
          });
        return freed;
      });
      if (!freed) throw new ConflictError(BUSY_MESSAGE[lock.busy() ?? "backup"]);
      if (freed.pictures) await this.check(at, { freed: true });
      return freed;
    });
    // The rows are gone and their files noted: what can't be removed now is by a later tick.
    await this.sweep().catch(() => undefined);
    return freed;
  }
}
