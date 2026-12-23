import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  CAMERA_MESSAGES,
  type CameraDetail,
  inQuietHours,
  localClock,
  type Photo,
  TIMELAPSE_HOURS,
  type TimelapseList,
  type TimelapsePage,
  type TimelapseQuery,
  type TimelapseSave,
  type TimelapseSummary,
} from "@rhizel/shared";
import { and, asc, count, desc, eq, isNotNull, isNull, max, min } from "drizzle-orm";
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
import { removePhotoFiles, writeAtomic } from "../photos/store.js";
import { timezoneFor } from "../settings/service.js";
import { seenBy } from "./sees.js";
import { type Cameras, type PreparedPicture, recordTimelapse } from "./service.js";
import { FULL_DAYS, listStills, pictureView, stillFile, thinStills } from "./stills.js";

type EquipmentRow = typeof equipment.$inferSelect;
type Hours = { from: string; to: string };
type Light = TimelapseSummary["lights"][number];

const HOUR_MS = 3_600_000;
/** How long into an hour its picture can still be taken. */
const DUE_MS = 20 * 60_000;
const MAX_WIDTH = 1280;

const hourOf = (t: Date) => new Date(Math.floor(t.getTime() / HOUR_MS) * HOUR_MS);
/** Local time decides, so the hours follow the clock change with the light's timer. */
const inHours = (at: Date, tz: string, hours: Hours[]) => {
  const { time } = localClock(at, tz);
  return hours.some((h) => inQuietHours(time, h));
};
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

type Deps = { db: Db; config: Config; cameras: Cameras; lock: BackupLock };

/**
 * Timelapses: one picture an hour while the light over what a camera sees is on, asked for by the scheduler through
 * the same queue, shared picture and limits as a viewer's. Its pictures are for looking at only, like all of a camera's.
 */
export class Timelapse {
  /** The local date older days were last thinned on. */
  private thinnedOn: string | null = null;

  constructor(private readonly deps: Deps) {}

  // ------------------------------------------------------------------------------------------ taking pictures

  /** One scheduler tick: takes the pictures that are due and, once a day, thins the old days. */
  async tick(now: Date): Promise<void> {
    const tz = await timezoneFor(this.deps.db, this.deps.config);
    const results = await Promise.allSettled([this.thin(now, tz), this.takeDue(now, tz)]);
    for (const r of results) if (r.status === "rejected") throw r.reason;
  }

  private async takeDue(now: Date, tz: string): Promise<void> {
    const { db } = this.deps;
    const hour = hourOf(now);
    if (now.getTime() - hour.getTime() >= DUE_MS) return;
    const due = await db
      .select({ device: equipment })
      .from(equipment)
      .innerJoin(camera, eq(camera.equipmentId, equipment.id))
      .leftJoin(cameraStill, and(eq(cameraStill.equipmentId, equipment.id), eq(cameraStill.hourAt, hour)))
      .where(and(eq(equipment.status, "active"), eq(camera.timelapse, true), isNull(cameraStill.id)));
    const results = await Promise.allSettled(due.map(({ device }) => this.take(device, hour, now, tz)));
    for (const r of results) if (r.status === "rejected") throw r.reason;
  }

  private async take(device: EquipmentRow, hour: Date, now: Date, tz: string): Promise<void> {
    const hours = hoursOf(await lightsOver(this.deps.db, device));
    if (!inHours(hour, tz, hours) || !inHours(now, tz, hours)) return;
    // Null when the camera gave none. The next tick asks again when the camera's own waiting time allows it.
    const frame = await this.deps.cameras.pictureSince(device.id, hour);
    if (frame) await this.store(device.id, hour, frame);
  }

  private async store(equipmentId: string, hour: Date, frame: { jpeg: Buffer; at: Date }): Promise<void> {
    const { db, config, lock } = this.deps;
    const { data, info } = await serial(() =>
      sharp(frame.jpeg)
        .resize({ width: MAX_WIDTH, withoutEnlargement: true })
        .jpeg({ quality: 80, mozjpeg: true })
        .toBuffer({ resolveWithObject: true }),
    );
    // A restore rewrites every table. Checked here too: the camera may have taken a while.
    if (lock.busy() === "restore") return;
    const done = lock.enterWrite();
    const id = randomUUID();
    const file = stillFile(id, hour);
    let kept = false;
    try {
      await writeAtomic(join(config.photoDir, file), data);
      kept = await db.transaction(async (tx) => {
        // Locked, so a camera deleted, retired or switched off meanwhile gets no picture, and no file is left behind.
        const [device] = await tx.select().from(equipment).where(eq(equipment.id, equipmentId)).for("share");
        const [row] = await tx.select().from(camera).where(eq(camera.equipmentId, equipmentId)).for("share");
        if (device?.status !== "active" || !row?.timelapse) return false;
        const size = { width: info.width, height: info.height, bytes: data.length };
        const made = await tx
          .insert(cameraStill)
          .values({ id, equipmentId, hourAt: hour, takenAt: frame.at, file, ...size })
          .onConflictDoNothing()
          .returning({ id: cameraStill.id });
        return made.length > 0;
      });
    } finally {
      if (!kept) await removePhotoFiles(config.photoDir, [file]);
      done();
    }
  }

  private async thin(now: Date, tz: string): Promise<void> {
    const { db, config, lock } = this.deps;
    const { date } = localClock(now, tz);
    // A backup being made reads the files it listed at its start: the next tick thins.
    if (this.thinnedOn === date || lock.busy()) return;
    const done = lock.enterWrite();
    try {
      const before = new Date(Date.parse(date) - FULL_DAYS * 24 * HOUR_MS).toISOString().slice(0, 10);
      await removePhotoFiles(config.photoDir, await thinStills(db, tz, before));
      this.thinnedOn = date;
    } finally {
      done();
    }
  }

  // ------------------------------------------------------------------------------------------ the app

  /** Turns the timelapse on or off. Never asks the camera; its pictures stay. */
  async set(id: string, on: boolean): Promise<CameraDetail> {
    const { db, cameras } = this.deps;
    await cameras.equipmentRow(db, id);
    await db.transaction(async (tx) => {
      const [device] = await tx.select().from(equipment).where(eq(equipment.id, id)).for("share");
      const [row] = await tx.select().from(camera).where(eq(camera.equipmentId, id)).for("update");
      if (!device || !row) throw new NotFoundError(CAMERA_MESSAGES.notConnected);
      if (row.timelapse === on) return;
      await tx.update(camera).set({ timelapse: on, updatedAt: clockNow() }).where(eq(camera.equipmentId, id));
      await recordTimelapse(tx, device, on);
    });
    return cameras.detail(id);
  }

  async summary(id: string): Promise<TimelapseSummary> {
    const { db, config, cameras } = this.deps;
    const device = await cameras.equipmentRow(db, id);
    const row = await cameras.rowOf(db, id);
    if (!row) throw new NotFoundError(CAMERA_MESSAGES.notConnected);
    const [have] = await db
      .select({
        n: count(),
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
    const next = takes ? nextHour(clockNow(), await timezoneFor(db, config), hours, have?.lastHour ?? null) : null;
    return {
      on: row.timelapse,
      count: have?.n ?? 0,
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

/** The hour of the next picture: this one while it can still be taken, else the first full hour in `hours`. */
function nextHour(now: Date, tz: string, hours: Hours[], lastHour: Date | null): Date | null {
  const current = hourOf(now);
  const due = now.getTime() - current.getTime() < DUE_MS && (lastHour === null || lastHour < current);
  if (due && inHours(current, tz, hours) && inHours(now, tz, hours)) return current;
  // Two days, for an hour the clock change skips. None at all: the light is never on at a full hour.
  for (let i = 1; i <= 48; i++) {
    const hour = new Date(current.getTime() + i * HOUR_MS);
    if (inHours(hour, tz, hours)) return hour;
  }
  return null;
}
