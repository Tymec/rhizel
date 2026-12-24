import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  CAMERA_MESSAGES,
  localClock,
  type Photo,
  TIMELAPSE_HOURS,
  type TimelapseList,
  type TimelapsePage,
  type TimelapseQuery,
  type TimelapseSave,
  type TimelapseSummary,
} from "@rhizel/shared";
import { and, asc, count, desc, eq, gte, isNotNull, lt, max, min, sum } from "drizzle-orm";
import sharp from "sharp";
import { z } from "zod";
import type { BackupLock } from "../backup/lock.js";
import { clockNow } from "../clock.js";
import type { Config } from "../config.js";
import type { Db, Executor, Tx } from "../db/client.js";
import { camera, cameraStill, equipment } from "../db/schema.js";
import { invalid, NotFoundError } from "../errors.js";
import { hhmm } from "../gear/energy.js";
import { processImage, serial } from "../photos/process.js";
import { writeAtomic } from "../photos/store.js";
import { timezoneFor } from "../settings/service.js";
import { seenBy } from "./sees.js";
import type { Cameras, PreparedPicture } from "./service.js";
import { dueSlot, type Hours, nextSlot, type Slot } from "./slots.js";
import { dropOldest, listStills, noteFile, pictureView, stillFile, strikeFile, usedBytes } from "./stills.js";
import { CameraStorage, type StorageDeps } from "./storage.js";

type EquipmentRow = typeof equipment.$inferSelect;
type CameraRow = typeof camera.$inferSelect;
type Light = TimelapseSummary["lights"][number];

const MAX_WIDTH = 1280;

const hoursOf = (lights: Light[]): Hours[] =>
  lights.length ? lights.map((l) => ({ from: l.on_at, to: l.off_at })) : [{ ...TIMELAPSE_HOURS }];

const noStill = () => new NotFoundError(CAMERA_MESSAGES.noStill);

/** The lights in use with on and off times that reach something this camera looks at now. */
async function lightsOver(db: Executor, device: EquipmentRow): Promise<Light[]> {
  const lights = await db
    .select()
    .from(equipment)
    .where(
      and(
        eq(equipment.kind, "light"),
        eq(equipment.status, "active"),
        eq(equipment.locationId, device.locationId),
        isNotNull(equipment.onAt),
        isNotNull(equipment.offAt),
      ),
    )
    .orderBy(asc(equipment.name), asc(equipment.id));
  if (!lights.length) return [];
  const seen = new Set((await seenBy(db, device)).map((t) => `${t.type}:${t.id}`));
  const out: Light[] = [];
  for (const l of lights) {
    const shared =
      (device.wholeRoom && l.wholeRoom) || (await seenBy(db, l)).some((t) => seen.has(`${t.type}:${t.id}`));
    if (shared) out.push({ id: l.id, name: l.name, on_at: hhmm(l.onAt)!, off_at: hhmm(l.offAt)! });
  }
  return out;
}

/** Whether a camera has a picture in a slot already, whatever its interval was then. */
async function taken(db: Executor, equipmentId: string, slot: Pick<Slot, "from" | "until">): Promise<boolean> {
  const { hourAt } = cameraStill;
  const [row] = await db
    .select({ id: cameraStill.id })
    .from(cameraStill)
    .where(and(eq(cameraStill.equipmentId, equipmentId), gte(hourAt, slot.from), lt(hourAt, slot.until)))
    .limit(1);
  return !!row;
}

type Deps = { db: Db; config: Config; cameras: Cameras; lock: BackupLock } & Pick<StorageDeps, "disk" | "notify">;

/**
 * Timelapses: a picture every so often while the light over what a camera sees is on, asked for by the scheduler
 * through the same queue, shared picture and limits as a viewer's. Its pictures are for looking at only, like all of
 * a camera's.
 */
export class Timelapse {
  /** The local date older days were last thinned on. */
  private thinnedOn: string | null = null;

  readonly storage: CameraStorage;

  constructor(private readonly deps: Deps) {
    this.storage = new CameraStorage(deps);
  }

  // ------------------------------------------------------------------------------------------ taking pictures

  /**
   * One scheduler tick: removes files left over, thins the old days once a day, then takes the pictures that are due
   * unless storage is full. One of these failing holds up none of the others.
   */
  async tick(now: Date): Promise<void> {
    const { db, config, lock } = this.deps;
    // A restore rewrites every table.
    if (lock.busy() === "restore") return;
    const errors: unknown[] = [];
    const attempt = async <T>(fn: () => Promise<T>): Promise<T | undefined> => {
      try {
        return await fn();
      } catch (err) {
        errors.push(err);
        return undefined;
      }
    };
    const done = lock.enterWrite();
    let room: { state: { stopped: boolean } | null } | undefined;
    const tz = await timezoneFor(db, config).catch((err: unknown) => {
      done();
      throw err;
    });
    try {
      await attempt(() => this.thin(now, tz));
      await attempt(() => this.storage.sweep());
      room = await attempt(() => this.storage.exclusive(() => this.storage.check(now)));
    } finally {
      done();
    }
    // Full: no camera is asked for a picture that can't be kept.
    if (room && !room.state?.stopped) await attempt(() => this.takeDue(now, tz));
    if (lock.busy() !== "restore") await attempt(() => this.storage.flush(now));
    if (errors.length) throw errors[0];
  }

  private async takeDue(now: Date, tz: string): Promise<void> {
    const on = await this.deps.db
      .select({ device: equipment, row: camera })
      .from(equipment)
      .innerJoin(camera, eq(camera.equipmentId, equipment.id))
      .where(and(eq(equipment.status, "active"), eq(camera.timelapse, true)));
    const results = await Promise.allSettled(on.map(({ device, row }) => this.take(device, row, now, tz)));
    for (const r of results) if (r.status === "rejected") throw r.reason;
  }

  private async take(device: EquipmentRow, row: CameraRow, now: Date, tz: string): Promise<void> {
    const { db, cameras } = this.deps;
    const slot = dueSlot(now, tz, row.timelapseEveryMin, hoursOf(await lightsOver(db, device)));
    if (!slot || (await taken(db, device.id, slot))) return;
    // Null when the camera gave none. The next tick asks again when the camera's own waiting time allows it.
    const frame = await cameras.pictureSince(device.id, slot.at);
    if (frame) await this.store(device.id, slot, frame, now);
  }

  private async store(equipmentId: string, slot: Slot, frame: { jpeg: Buffer; at: Date }, now: Date): Promise<void> {
    const { data, info } = await serial(() =>
      sharp(frame.jpeg)
        .resize({ width: MAX_WIDTH, withoutEnlargement: true })
        .jpeg({ quality: 80, mozjpeg: true })
        .toBuffer({ resolveWithObject: true }),
    );
    const size = { width: info.width, height: info.height, bytes: data.length };
    const made = await this.storage.exclusive(() => this.keep(equipmentId, slot, frame.at, data, size, now));
    // Its own file when it wasn't kept, and those of the pictures that made room.
    if (made !== "kept") await this.storage.sweep();
  }

  /** Alone in `exclusive`: writes the file and its row, both or neither, and makes room when that is the setting. */
  private async keep(
    equipmentId: string,
    slot: Slot,
    takenAt: Date,
    data: Buffer,
    size: { width: number; height: number; bytes: number },
    now: Date,
  ): Promise<"kept" | "made room" | "left out"> {
    const { db, config, lock } = this.deps;
    // Checked here too: the camera may have taken a while.
    if (lock.busy() === "restore") return "left out";
    const written = lock.enterWrite();
    let deleted: (() => void) | null = null;
    try {
      const { state, action, limit, used } = await this.storage.check(now, { need: size.bytes });
      if (state?.stopped) return "left out";
      const makeRoom = action === "delete_oldest" && used + size.bytes > limit;
      // Nothing is deleted while a backup reads the files: the next tick tries again.
      if (makeRoom) {
        deleted = lock.enterDelete();
        if (!deleted) return "left out";
      }
      const id = randomUUID();
      const file = stillFile(id, slot.at);
      await noteFile(db, file);
      await writeAtomic(join(config.photoDir, file), data);
      return await db.transaction(async (tx) => {
        // Locked, so a camera deleted, retired or switched off meanwhile gets no picture, and no file is left behind.
        const [device] = await tx.select().from(equipment).where(eq(equipment.id, equipmentId)).for("share");
        const [row] = await tx.select().from(camera).where(eq(camera.equipmentId, equipmentId)).for("share");
        if (device?.status !== "active" || !row?.timelapse || (await taken(tx, equipmentId, slot))) return "left out";
        // Measured again here: a camera deleted since then has made room already.
        const gone = makeRoom ? await dropOldest(tx, (await usedBytes(tx)) + size.bytes - limit) : null;
        await tx.insert(cameraStill).values({ id, equipmentId, hourAt: slot.at, takenAt, file, ...size });
        await strikeFile(tx, file);
        return gone?.pictures ? "made room" : "kept";
      });
    } finally {
      deleted?.();
      written();
    }
  }

  private async thin(now: Date, tz: string): Promise<void> {
    const { date } = localClock(now, tz);
    // A backup being made reads the files it listed at its start: a later tick thins.
    if (this.thinnedOn !== date && (await this.storage.thin(tz, date))) this.thinnedOn = date;
  }

  // ------------------------------------------------------------------------------------------ the app

  async summary(id: string): Promise<TimelapseSummary> {
    const { db, config, cameras } = this.deps;
    const device = await cameras.equipmentRow(db, id);
    const row = await cameras.rowOf(db, id);
    if (!row) throw new NotFoundError(CAMERA_MESSAGES.notConnected);
    const [have] = await db
      .select({
        n: count(),
        bytes: sum(cameraStill.bytes),
        first: min(cameraStill.takenAt),
        last: max(cameraStill.takenAt),
        lastHour: max(cameraStill.hourAt),
      })
      .from(cameraStill)
      .where(eq(cameraStill.equipmentId, id));
    const lights = await lightsOver(db, device);
    const hours = hoursOf(lights);
    const { state } = cameras.info(row);
    const takes = row.timelapse && device.status === "active" && state !== "login_refused" && state !== "login_missing";
    const storage = await this.storage.state();
    const stopped = storage?.stopped ? storage : null;
    const next =
      takes && !stopped
        ? nextSlot(clockNow(), await timezoneFor(db, config), row.timelapseEveryMin, hours, have?.lastHour ?? null)
        : null;
    return {
      on: row.timelapse,
      count: have?.n ?? 0,
      bytes: Number(have?.bytes ?? 0),
      stopped,
      first_at: have?.first?.toISOString() ?? null,
      last_at: have?.last?.toISOString() ?? null,
      lights,
      hours,
      next_at: next?.toISOString() ?? null,
    };
  }

  async list(id: string, q: TimelapseQuery): Promise<TimelapsePage> {
    const { db, config, cameras } = this.deps;
    await cameras.equipmentRow(db, id);
    const { rows, total, next } = await listStills(db, id, await timezoneFor(db, config), q);
    return { pictures: rows.map(pictureView), total, next };
  }

  /** For the assistant: one picture a day, or all of `day`; newest first, without URLs (they need the app's login). */
  async recent(id: string, q: { day?: string | undefined; before?: string | undefined; limit: number }) {
    const { db, config, cameras } = this.deps;
    const { name } = await cameras.equipmentRow(db, id);
    const after = z.iso.datetime().optional().safeParse(q.before);
    if (!after.success) throw invalid("before must be the previous answer's next");
    const { rows, total, next } = await listStills(db, id, await timezoneFor(db, config), {
      ...(q.day ? { mode: "hour", from: q.day, to: q.day } : { mode: "day" }),
      newestFirst: true,
      after: after.data,
      limit: q.limit,
    });
    const owner = { type: "camera", id, name };
    return {
      photos: rows.map((r) => ({ id: r.id, taken_at: r.takenAt.toISOString(), caption: null, owner })),
      total,
      next,
    };
  }

  /** Every camera that has pictures, for the Gallery. */
  async all(): Promise<TimelapseList> {
    const { db } = this.deps;
    const counts = db
      .select({
        equipmentId: cameraStill.equipmentId,
        n: count().as("n"),
        first: min(cameraStill.takenAt).as("first"),
        lastHour: max(cameraStill.hourAt).as("last_hour"),
      })
      .from(cameraStill)
      .groupBy(cameraStill.equipmentId)
      .as("counts");
    const rows = await db
      .select({ device: equipment, on: camera.timelapse, n: counts.n, first: counts.first, latest: cameraStill })
      .from(counts)
      .innerJoin(
        cameraStill,
        and(eq(cameraStill.equipmentId, counts.equipmentId), eq(cameraStill.hourAt, counts.lastHour)),
      )
      .innerJoin(equipment, eq(equipment.id, counts.equipmentId))
      .leftJoin(camera, eq(camera.equipmentId, counts.equipmentId))
      .orderBy(desc(cameraStill.takenAt), asc(equipment.name));
    return {
      timelapses: rows.map((r) => ({
        equipment_id: r.device.id,
        name: r.device.name,
        active: r.device.status === "active",
        on: r.on ?? false,
        count: r.n,
        first_at: (r.first ?? r.latest.takenAt).toISOString(),
        last_at: r.latest.takenAt.toISOString(),
        latest: pictureView(r.latest),
      })),
    };
  }

  /** One picture and when it was taken; 404 once it is thinned out, or its file is missing. */
  async picture(id: string, pictureId: string): Promise<{ jpeg: Buffer; at: Date }> {
    const [row] = await this.deps.db
      .select()
      .from(cameraStill)
      .where(and(eq(cameraStill.id, pictureId), eq(cameraStill.equipmentId, id)));
    if (!row) throw noStill();
    const jpeg = await readFile(join(this.deps.config.photoDir, row.file)).catch((err: NodeJS.ErrnoException) => {
      if (err.code === "ENOENT") throw noStill();
      throw err;
    });
    return { jpeg, at: row.takenAt };
  }

  /** Like `Cameras.prepare`: before the transaction `save` runs in. */
  async prepare(id: string, pictureId: string): Promise<PreparedPicture> {
    const { jpeg, at } = await this.picture(id, pictureId);
    return { img: await processImage(jpeg), at };
  }

  /** Stores a picture as an ordinary photo with its own date, of one thing the camera looks at now. */
  async save(
    ex: Db | Tx,
    id: string,
    picture: PreparedPicture,
    save: TimelapseSave,
    written: string[],
  ): Promise<Photo> {
    const { cameras } = this.deps;
    return cameras.saveOn(ex, await cameras.equipmentRow(ex, id), picture, save, written);
  }
}
