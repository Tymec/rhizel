import { existsSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { EquipmentView, Photo, TimelapseList, TimelapsePage, TimelapseSummary } from "@rhizel/shared";
import { and, asc, eq, sql } from "drizzle-orm";
import sharp from "sharp";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { USER, withActor } from "../src/activity/context.js";
import { writeBackup } from "../src/backup/archive.js";
import { restoreBackup } from "../src/backup/restore.js";
import { Cameras } from "../src/cameras/service.js";
import { stillFile } from "../src/cameras/stills.js";
import { Timelapse } from "../src/cameras/timelapse.js";
import { useClock } from "../src/clock.js";
import { applyMigrations, dropAppSchema, migrationJournal } from "../src/db/migrate.js";
import { activity, camera, cameraStill, photo } from "../src/db/schema.js";
import { makeTick } from "../src/notify/scheduler.js";
import { readTarGz, sink, writeTarGz } from "./backupHelpers.js";
import { type FakeCamera, fakeCamera, testNet } from "./cameraHelpers.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, ROOMY, type TestApp } from "./helpers.js";
import { makeKey, mcpClient } from "./mcpClient.js";

const RETRY = 300;
const NONE = { kind: "none" };
const LOGIN = { kind: "password", username: "viewer", password: "hunter2-secret" };
let t: TestApp;
let cam: FakeCamera;
let clock = new Date("2026-06-10T00:00:00Z");
let restoreClock: () => void;
const cameras = { net: testNet(), limits: { totalMs: 2000 }, timing: { freshMs: 0, retryMs: RETRY } };
const { api, ok, room, vessel } = careApi(() => t);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const down: FakeCamera["handle"] = (req) => req.socket.destroy();
const refusing: FakeCamera["handle"] = (_req, res) =>
  res.writeHead(401, { "www-authenticate": 'Basic realm="cam"' }).end();
const zone = (timezone: string) => ok("PATCH", "/api/settings", { timezone });
const at = (iso: string) => {
  clock = new Date(iso);
  return clock;
};
const tick = (iso: string, on: Timelapse = t.app.timelapse) => on.tick(at(iso));
const base = (id: string) => `/api/equipment/${id}/camera/timelapse`;
const add = async (location_id: string, extra: object = {}, connection: object = {}): Promise<EquipmentView> => {
  const made = await ok(
    "POST",
    "/api/cameras",
    {
      location_id,
      name: "Shelf cam",
      power: "none",
      ...(!("serves" in extra) && { whole_room: true }),
      connection: { url: `${cam.origin}/snap.jpg`, login: NONE, timelapse: true, ...connection },
      ...extra,
    },
    201,
  );
  cam.asked.length = 0;
  return made;
};
const light = (location_id: string, on_at: string | null, off_at: string | null, extra: object = {}) =>
  ok(
    "POST",
    "/api/equipment",
    {
      location_id,
      kind: "light",
      name: "Shelf light",
      watts: 50,
      ...(!("serves" in extra) && { whole_room: true }),
      ...(on_at && { on_at, off_at }),
      ...extra,
    },
    201,
  ) as Promise<EquipmentView>;
const stills = (id: string) =>
  t.db.select().from(cameraStill).where(eq(cameraStill.equipmentId, id)).orderBy(asc(cameraStill.hourAt));
const hoursTaken = async (id: string) => (await stills(id)).map((r) => r.hourAt.toISOString().slice(5, 13));
const onDisk = (file: string) => existsSync(join(t.photoDir, file));
const summary = (id: string): Promise<TimelapseSummary> => ok("GET", base(id));
const list = (id: string, query = ""): Promise<TimelapsePage> => ok("GET", `${base(id)}/pictures${query}`);
/** Ticks at five past each of `n` hours from `from`. */
const run = async (from: string, n: number) => {
  for (let i = 0; i < n; i++) await tick(new Date(Date.parse(from) + i * 3_600_000 + 5 * 60_000).toISOString());
};
/** A picture as the scheduler would have stored it. */
const put = async (id: string, iso: string) => {
  const hour = new Date(iso);
  const stillId = crypto.randomUUID();
  const file = stillFile(stillId, hour);
  await mkdir(dirname(join(t.photoDir, file)), { recursive: true });
  const jpeg = await sharp({ create: { width: 16, height: 9, channels: 3, background: "#383" } })
    .jpeg()
    .toBuffer();
  await writeFile(join(t.photoDir, file), jpeg);
  await t.db.insert(cameraStill).values({
    id: stillId,
    equipmentId: id,
    hourAt: hour,
    takenAt: new Date(hour.getTime() + 60_000),
    file,
    width: 16,
    height: 9,
    bytes: jpeg.length,
  });
  return { id: stillId, file };
};

beforeAll(async () => {
  restoreClock = useClock({ now: () => new Date(clock) });
  cam = await fakeCamera();
  t = await makeTestApp({ species: true, cameras });
});
afterAll(async () => {
  await t?.close();
  await cam?.close();
  restoreClock?.();
});
beforeEach(async () => {
  cam.asked.length = 0;
  cam.handle = cam.jpeg;
  await zone("UTC");
});
// Each test's cameras stop with it.
afterEach(async () => void (await t.db.update(camera).set({ timelapse: false })));

describe("taking a picture", () => {
  it("takes one for an hour, across ticks and a restart, shrunk and without metadata", async () => {
    const big = await sharp({ create: { width: 1900, height: 950, channels: 3, background: "#3a7" } })
      .jpeg()
      .withExif({ IFD0: { Copyright: "camera-owner-name" } })
      .toBuffer();
    cam.handle = (_req, res) => res.writeHead(200, { "content-type": "image/jpeg" }).end(big);
    const { id } = await add(await room());
    await tick("2026-06-10T10:01:00Z");
    await tick("2026-06-10T10:02:00Z");
    // A restart: nothing is held in memory.
    const { db, config, backupLock: lock } = t.app;
    const fresh = () =>
      new Timelapse({ ...ROOMY, db, config, lock, cameras: new Cameras(db, config.photoDir, cameras) });
    await tick("2026-06-10T10:03:00Z", fresh());
    expect(cam.asked).toHaveLength(1);
    const [row, ...more] = await stills(id);
    expect(more).toEqual([]);
    expect(row).toMatchObject({ hourAt: new Date("2026-06-10T10:00:00Z"), takenAt: new Date("2026-06-10T10:01:00Z") });
    expect(row).toMatchObject({ width: 1280, height: 640, file: `stills/2026/06/${row!.id}.jpg` });
    const stored = readFileSync(join(t.photoDir, row!.file));
    expect(stored.length).toBe(row!.bytes);
    expect((await sharp(stored).metadata()).exif).toBeUndefined();

    // Two at the same moment: one row, and the loser leaves no file.
    at("2026-06-10T11:01:00Z");
    await Promise.all([fresh().tick(clock), fresh().tick(clock)]);
    const rows = await stills(id);
    expect(rows).toHaveLength(2);
    const files = (await readdir(join(t.photoDir, "stills/2026/06"))).sort();
    expect(files).toEqual(rows.map((r) => `${r.id}.jpg`).sort());
  });

  it("only in the first 20 minutes, only when switched on and in use", async () => {
    const { id } = await add(await room());
    await tick("2026-06-10T12:20:00Z");
    expect(cam.asked).toEqual([]);
    await ok("PATCH", `/api/equipment/${id}/camera`, { timelapse: false });
    await tick("2026-06-10T13:01:00Z");
    expect(cam.asked).toEqual([]);
    await ok("PATCH", `/api/equipment/${id}/camera`, { timelapse: true });
    await tick("2026-06-10T13:19:00Z");
    await ok("POST", `/api/equipment/${id}/retire`);
    await tick("2026-06-10T14:01:00Z");
    expect(await hoursTaken(id)).toEqual(["06-10T13"]);
    expect(await summary(id)).toMatchObject({ on: true, count: 1, next_at: null });
  });

  it("tries a camera that doesn't answer again within the hour, at its own pace, and says nothing", async () => {
    const { id } = await add(await room());
    const before = (await t.db.select().from(activity)).length;
    cam.handle = down;
    await tick("2026-06-10T10:01:00Z");
    const asked = cam.asked.length;
    expect(asked).toBeGreaterThan(0);
    await tick("2026-06-10T10:02:00Z");
    expect(cam.asked).toHaveLength(asked);
    cam.handle = cam.jpeg;
    await sleep(RETRY + 50);
    await tick("2026-06-10T10:03:00Z");
    expect(await hoursTaken(id)).toEqual(["06-10T10"]);
    expect((await t.db.select().from(activity)).length).toBe(before);
  });

  it("waits for a picture from this hour when the camera still serves an older one", async () => {
    const { id } = await add(await room());
    const saved = (minutesAgo: number): FakeCamera["handle"] => {
      const time = new Date(Date.now() - minutesAgo * 60_000).toUTCString();
      return (req, res) => {
        res.setHeader("last-modified", time);
        return cam.jpeg(req, res);
      };
    };
    cam.handle = saved(9);
    await tick("2026-06-10T10:05:00Z");
    expect(await stills(id)).toEqual([]);
    cam.handle = saved(2);
    await sleep(RETRY + 50);
    // Half a minute in: the camera's times are in whole seconds, so the picture's own can be one earlier.
    await tick("2026-06-10T10:12:30Z");
    const [still] = await stills(id);
    expect(still?.takenAt.toISOString().slice(0, 15)).toBe("2026-06-10T10:1");
  });

  it("never asks a camera that refused its login, nor one without a login", async () => {
    const { id } = await add(await room(), {}, { login: LOGIN });
    cam.handle = refusing;
    await tick("2026-06-10T10:01:00Z");
    expect(cam.asked.length).toBeGreaterThan(0);
    cam.asked.length = 0;
    await sleep(RETRY + 50);
    const { db, config, backupLock: lock } = t.app;
    await tick("2026-06-10T10:05:00Z");
    await tick("2026-06-10T11:01:00Z");
    const restarted = new Timelapse({ ...ROOMY, db, config, lock, cameras: new Cameras(db, config.photoDir, cameras) });
    await tick("2026-06-10T12:01:00Z", restarted);
    expect(cam.asked).toEqual([]);
    expect(await summary(id)).toMatchObject({ on: true, count: 0, next_at: null });

    await db.update(camera).set({ secret: null, refusedAt: null }).where(eq(camera.equipmentId, id));
    await tick("2026-06-10T13:01:00Z");
    expect(cam.asked).toEqual([]);
    expect((await summary(id)).next_at).toBeNull();
  });

  it("stores nothing while a backup is restored, or for a camera switched off while it was asked", async () => {
    const { id } = await add(await room());
    const release = t.app.backupLock.take("restore");
    await tick("2026-06-10T10:01:00Z").finally(release);
    expect(await stills(id)).toEqual([]);
    cam.handle = async (req, res) => {
      await t.db.update(camera).set({ timelapse: false }).where(eq(camera.equipmentId, id));
      cam.jpeg(req, res);
    };
    const files = () => readdir(join(t.photoDir, "stills/2026/06"));
    const before = await files();
    await tick("2026-06-10T11:01:00Z");
    expect([await stills(id), await files()]).toEqual([[], before]);
  });

  it("runs from the scheduler, and a failure there holds nothing up", async () => {
    const { id } = await add(await room());
    const warned: string[] = [];
    const log = { info() {}, debug() {}, error() {}, warn: (_o: object, m: string) => warned.push(m) } as never;
    let broken = true;
    const run = makeTick({
      db: t.db,
      config: t.app.config,
      log,
      lock: t.app.backupLock,
      timelapse: () => ({ tick: (n) => (broken ? Promise.reject(new Error("no")) : t.app.timelapse.tick(n)) }),
    });
    await run(at("2026-06-10T10:01:00Z"), { catchUp: true });
    expect(warned).toContain("timelapse pictures failed");
    broken = false;
    await run(at("2026-06-10T10:02:00Z"), { catchUp: true });
    expect(await hoursTaken(id)).toEqual(["06-10T10"]);
  });
});

describe("the hours", () => {
  it("are 08:00 to 20:00 without a light on a schedule", async () => {
    const home = await room();
    const { id } = await add(home);
    // No times, retired, or in another room: none of them counts.
    await light(home, null, null);
    const old = await light(home, "00:00", "23:00");
    await ok("POST", `/api/equipment/${old.id}/retire`);
    await light(await room(), "00:00", "23:00");
    await run("2026-06-10T00:00:00Z", 24);
    expect((await hoursTaken(id)).map((h) => h.slice(-2))).toEqual([
      "08",
      "09",
      "10",
      "11",
      "12",
      "13",
      "14",
      "15",
      "16",
      "17",
      "18",
      "19",
    ]);
    expect(await summary(id)).toMatchObject({ lights: [], hours: [{ from: "08:00", to: "20:00" }] });
  });

  it("follow only the lights that reach what it sees, all of them together", async () => {
    const home = await room();
    const tray = (await vessel(home)).id;
    const other = (await vessel(home)).id;
    const { id } = await add(home, { serves: [{ type: "vessel", id: tray }] });
    const serves = [{ type: "vessel", id: tray }];
    const a = await light(home, "06:00", "08:00", { name: "A", serves });
    const b = await light(home, "07:30", "10:00", { name: "B", serves });
    await light(home, "12:00", "20:00", { name: "C", serves: [{ type: "vessel", id: other }] });
    await run("2026-06-10T04:00:00Z", 12);
    expect((await hoursTaken(id)).map((h) => h.slice(-2))).toEqual(["06", "07", "08", "09"]);
    expect(await summary(id)).toMatchObject({
      lights: [
        { id: a.id, name: "A", on_at: "06:00", off_at: "08:00" },
        { id: b.id, name: "B", on_at: "07:30", off_at: "10:00" },
      ],
      hours: [
        { from: "06:00", to: "08:00" },
        { from: "07:30", to: "10:00" },
      ],
      next_at: "2026-06-11T06:00:00.000Z",
    });
  });

  it("run past midnight and follow the local time over both clock changes", async () => {
    await zone("Europe/Berlin");
    const home = await room();
    const { id } = await add(home);
    await light(home, "22:00", "04:00");
    // 29 March: 02:00 is skipped, so 22, 23, 00, 01, 03 local.
    await run("2026-03-28T18:00:00Z", 12);
    expect(await hoursTaken(id)).toEqual(["03-28T21", "03-28T22", "03-28T23", "03-29T00", "03-29T01"]);
    await t.db.delete(cameraStill).where(eq(cameraStill.equipmentId, id));
    // 25 October: 02:00 comes twice, so 22, 23, 00, 01, 02, 02, 03 local.
    await run("2026-10-24T18:00:00Z", 12);
    expect(await hoursTaken(id)).toEqual([
      "10-24T20",
      "10-24T21",
      "10-24T22",
      "10-24T23",
      "10-25T00",
      "10-25T01",
      "10-25T02",
    ]);
    at("2026-10-25T09:00:00Z");
    expect((await summary(id)).next_at).toBe("2026-10-25T21:00:00.000Z");
  });

  it("say when the next picture is due", async () => {
    const home = await room();
    const { id } = await add(home);
    const next = async (iso: string) => {
      at(iso);
      return (await summary(id)).next_at;
    };
    expect(await next("2026-06-10T10:05:00Z")).toBe("2026-06-10T10:00:00.000Z");
    expect(await next("2026-06-10T10:20:00Z")).toBe("2026-06-10T11:00:00.000Z");
    expect(await next("2026-06-10T19:30:00Z")).toBe("2026-06-11T08:00:00.000Z");
    await tick("2026-06-10T10:05:00Z");
    expect(await summary(id)).toMatchObject({
      count: 1,
      first_at: "2026-06-10T10:05:00.000Z",
      last_at: "2026-06-10T10:05:00.000Z",
      next_at: "2026-06-10T11:00:00.000Z",
    });
    // On for less than an hour and never on the hour: no picture at all.
    await light(home, "10:10", "10:50");
    expect(await next("2026-06-10T10:15:00Z")).toBeNull();
  });
});

describe("old days", () => {
  it("keep the picture nearest noon, and photos are left alone", async () => {
    await zone("Europe/Berlin");
    const home = await room();
    const tray = (await vessel(home)).id;
    const { id } = await add(home, {}, { timelapse: false });
    // Local time is two hours ahead; the second day has none at noon, and its two nearest are as far from it.
    const gone = [await put(id, "2026-05-01T06:00:00Z"), await put(id, "2026-05-01T12:00:00Z")];
    const noon = await put(id, "2026-05-01T10:00:00Z");
    // 00:00 local on 2 May is still 1 May in UTC.
    gone.push(await put(id, "2026-05-01T22:00:00Z"), await put(id, "2026-05-02T11:00:00Z"));
    const early = await put(id, "2026-05-02T09:00:00Z");
    const recent = [await put(id, "2026-05-03T06:00:00Z"), await put(id, "2026-05-03T07:00:00Z")];
    const saved: Photo = await ok(
      "POST",
      `${base(id)}/pictures/${gone[0]!.id}/save`,
      { target: { type: "vessel", id: tray } },
      201,
    );
    const [kept] = await t.db.select().from(photo).where(eq(photo.id, saved.id));

    // 90 days back from 1 August is 3 May.
    const { db, config, backupLock: lock } = t.app;
    const fresh = new Timelapse({ ...ROOMY, db, config, lock, cameras: t.app.cameras });
    // Not while a backup reads the files; the next tick does it.
    await tick("2026-08-01T10:29:00Z", fresh).finally(lock.take("backup"));
    expect(await stills(id)).toHaveLength(8);
    await tick("2026-08-01T10:30:00Z", fresh);
    expect((await stills(id)).map((r) => r.id)).toEqual([noon, early, ...recent].map((r) => r.id));
    expect(gone.map((r) => onDisk(r.file))).toEqual([false, false, false, false]);
    expect([noon, early, ...recent].every((r) => onDisk(r.file))).toBe(true);
    expect([onDisk(kept!.file), onDisk(kept!.thumb)]).toEqual([true, true]);
    expect((await api("GET", `${base(id)}/pictures/${gone[0]!.id}`)).statusCode).toBe(404);

    // Once a day.
    await put(id, "2026-05-01T07:00:00Z");
    await tick("2026-08-01T11:30:00Z", fresh);
    expect(await stills(id)).toHaveLength(5);
    await tick("2026-08-02T10:30:00Z", fresh);
    // 3 May is old now too.
    expect(await stills(id)).toHaveLength(3);
  });
});

describe("looking and saving", () => {
  it("lists by day or hour, in a range, page by page", async () => {
    await zone("Europe/Berlin");
    const { id, name } = await add(await room(), { name: "List cam" });
    for (const h of ["01T06", "01T10", "01T12", "02T09", "02T22", "03T10"]) await put(id, `2026-07-${h}:00:00Z`);
    const hours = (p: TimelapsePage) => p.pictures.map((x) => x.hour_at.slice(8, 13));
    const days = await list(id);
    // 22:00 UTC on the 2nd is midnight on the 3rd.
    expect([hours(days), days.total, days.next]).toEqual([["01T10", "02T09", "03T10"], 3, null]);
    expect(hours(await list(id, "?mode=hour"))).toEqual(["01T06", "01T10", "01T12", "02T09", "02T22", "03T10"]);
    expect(hours(await list(id, "?mode=hour&from=2026-07-02&to=2026-07-02"))).toEqual(["02T09"]);
    expect(hours(await list(id, "?mode=hour&from=2026-07-03"))).toEqual(["02T22", "03T10"]);
    const first = await list(id, "?limit=2");
    expect([hours(first), first.total]).toEqual([["01T10", "02T09"], 3]);
    const second = await list(id, `?limit=2&after=${first.next}`);
    expect([hours(second), second.total, second.next]).toEqual([["03T10"], 3, null]);
    for (const bad of ["?mode=week", "?from=yesterday", "?limit=501", "?after=x", "?x=1"])
      expect([bad, (await api("GET", `${base(id)}/pictures${bad}`)).statusCode]).toEqual([bad, 400]);

    const all: TimelapseList = await ok("GET", "/api/cameras/timelapses");
    expect(all.timelapses.find((x) => x.equipment_id === id)).toEqual({
      equipment_id: id,
      name,
      active: true,
      on: true,
      count: 6,
      first_at: "2026-07-01T06:01:00.000Z",
      last_at: "2026-07-03T10:01:00.000Z",
      latest: days.pictures[2],
    });
    expect(all.timelapses.every((x) => x.count > 0)).toBe(true);
  });

  it("sends a picture the browser can keep, and only from its own camera", async () => {
    const home = await room();
    const { id } = await add(home);
    const other = await add(home);
    const still = await put(id, "2026-07-01T10:00:00Z");
    const [view] = (await list(id)).pictures;
    const res = await api("GET", view!.url);
    expect(res.statusCode).toBe(200);
    expect(res.headers).toMatchObject({
      "content-type": "image/jpeg",
      "cache-control": "private, max-age=31536000, immutable",
      "x-content-type-options": "nosniff",
    });
    expect((await sharp(res.rawPayload).metadata()).width).toBe(16);
    const missing = await api("GET", `${base(other.id)}/pictures/${still.id}`);
    expect([missing.statusCode, missing.headers["cache-control"]]).toEqual([404, "private, no-store"]);
    await rm(join(t.photoDir, still.file));
    const lost = await api("GET", view!.url);
    expect([lost.statusCode, lost.headers["cache-control"]]).toEqual([404, "private, no-store"]);
  });

  it("saves one as an ordinary photo with its own date, on what the camera sees now", async () => {
    at("2026-07-20T10:30:00Z");
    const home = await room();
    const tray = (await vessel(home)).id;
    const { id } = await add(home, { serves: [{ type: "vessel", id: tray }] });
    const still = await put(id, "2026-07-01T10:00:00Z");
    const save = (target: object, extra: object = {}) =>
      api("POST", `${base(id)}/pictures/${still.id}/save`, { target, ...extra });
    await ok("POST", `/api/equipment/${id}/retire`);
    const res = await save({ type: "vessel", id: tray }, { caption: "Day 1" });
    expect(res.statusCode, res.body).toBe(201);
    const saved: Photo = res.json();
    expect(saved).toMatchObject({
      owner_type: "vessel",
      owner_id: tray,
      caption: "Day 1",
      taken_at: "2026-07-01T10:01:00.000Z",
    });
    expect((await save({ type: "vessel", id: (await vessel(home)).id })).statusCode).toBe(400);
    // Undo: the photo goes, the timelapse keeps its picture.
    await ok("DELETE", `/api/photos/${saved.id}`, undefined, 204);
    expect(await stills(id)).toHaveLength(1);
    expect(onDisk(still.file)).toBe(true);
  });

  it("the assistant reads them by day and can't switch anything", async () => {
    const { id } = await add(await room(), { name: "Assist cam" });
    for (const h of ["01T10", "01T12", "02T09", "02T12"]) await put(id, `2026-07-${h}:00:00Z`);
    const c = await mcpClient(t, (await makeKey(t, "Helper")).token);
    try {
      const call = async (args: object) => {
        const res = await c.callTool({ name: "list_photos", arguments: args as Record<string, unknown> });
        const text = (res.content as { text: string }[])[0]!.text;
        return res.isError ? { error: text } : JSON.parse(text);
      };
      const taken = (r: { photos: { taken_at: string }[] }) => r.photos.map((p) => p.taken_at.slice(8, 13));
      const first = await call({ camera_id: id, limit: 1 });
      expect([taken(first), first.total]).toEqual([["02T12"], 2]);
      expect(first.photos[0].owner).toEqual({ type: "camera", id, name: "Assist cam" });
      expect(JSON.stringify(first)).not.toContain("/api/");
      const rest = await call({ camera_id: id, limit: 1, before: first.next });
      expect([taken(rest), rest.next]).toEqual([["01T12"], null]);
      expect(taken(await call({ camera_id: id, day: "2026-07-01" }))).toEqual(["01T12", "01T10"]);
      for (const bad of [{ day: "2026-07-01" }, { camera_id: id, kind: "plant" }, { camera_id: id, before: "x" }])
        expect(await call(bad)).toHaveProperty("error");
      const { tools } = await c.listTools();
      expect(JSON.stringify(tools.map((x) => x.inputSchema.properties))).not.toMatch(/"timelapse"/);
    } finally {
      await c.close();
    }
  });
});

describe("the switch", () => {
  it("is off unless asked for, kept by a new address, and in Activity when it changes", async () => {
    const home = await room();
    const { id } = await add(home, {}, { timelapse: undefined });
    const on = async () => (await ok("GET", `/api/equipment/${id}/camera`)).timelapse;
    const log = async () =>
      (
        await t.db
          .select({ data: activity.data })
          .from(activity)
          .where(and(eq(activity.action, "equipment.timelapse"), eq(activity.targetId, id)))
      ).map((r) => (r.data as { on: boolean }).on);
    expect([await on(), await log()]).toEqual([false, []]);
    expect(await ok("PATCH", `/api/equipment/${id}/camera`, { timelapse: true })).toMatchObject({ timelapse: true });
    await ok("PATCH", `/api/equipment/${id}/camera`, { timelapse: true });
    expect([cam.asked, await log()]).toEqual([[], [true]]);
    const connection = { url: `${cam.origin}/other.jpg`, login: NONE };
    await ok("PUT", `/api/equipment/${id}/camera`, connection);
    expect([await on(), await log()]).toEqual([true, [true]]);
    await ok("PUT", `/api/equipment/${id}/camera`, { ...connection, timelapse: false });
    expect([await on(), (await log()).sort()]).toEqual([false, [false, true]]);
    expect((await api("POST", "/api/cameras/test", { ...connection, timelapse: true })).statusCode).toBe(400);
    const lamp = await light(home, "06:00", "22:00");
    expect((await api("PATCH", `/api/equipment/${lamp.id}/camera`, { timelapse: true })).statusCode).toBe(400);
  });

  it("deleting the camera says how many pictures go, and removes them with their files", async () => {
    const { id } = await add(await room());
    const files = [await put(id, "2026-07-01T10:00:00Z"), await put(id, "2026-07-01T11:00:00Z")];
    expect((await ok("GET", `/api/equipment/${id}`)).delete_counts).toMatchObject({ stills: 2, photos: 0 });
    const res = await api("DELETE", `/api/equipment/${id}`);
    expect(res.statusCode, res.body).toBeLessThan(300);
    expect(await stills(id)).toEqual([]);
    expect(files.map((f) => onDisk(f.file))).toEqual([false, false]);
  });
});

describe("a backup", () => {
  const restore = (to: TestApp, file: string) =>
    withActor(USER, () => restoreBackup(to.db, to.app.config, to.app.backupLock, file));
  let work: string;
  beforeAll(async () => {
    work = await mkdtemp(join(tmpdir(), "rhizel-still-backup-"));
  });
  afterAll(async () => rm(work, { recursive: true, force: true }));

  it("brings the pictures back, refuses a row naming another file, and older ones have none", async () => {
    const { id } = await add(await room(), {}, { in_backups: true });
    const still = await put(id, "2026-07-01T10:00:00Z");
    const out = sink();
    await writeBackup(t.db, t.app.config, out.stream);
    const variant = async (name: string, edit: (tables: Record<string, Record<string, unknown>[]>) => void) => {
      const entries = await readTarGz(out.bytes());
      const data = JSON.parse(entries[1]!.data.toString());
      edit(data.tables);
      entries[1]!.data = Buffer.from(JSON.stringify(data));
      const file = join(work, name);
      await writeFile(file, await writeTarGz(entries.map((e) => ({ name: e.name, data: e.data }))));
      return file;
    };
    const exported = (await ok("GET", "/api/export.json")).tables.camera_stills;
    expect(exported).toContainEqual(expect.objectContaining({ id: still.id, equipment_id: id, file: still.file }));

    const dst = await makeTestApp({ species: true, cameras });
    try {
      for (const file of ["2026/07/x.jpg", `stills/2026/07/${id}.jpg`, `../${still.file}`, null]) {
        const bad = await variant("bad.tar.gz", (x) => {
          x.camera_stills!.find((r) => r.id === still.id)!.file = file;
        });
        await expect(restore(dst, bad)).rejects.toThrow("(camera_stills)");
      }
      await restore(dst, await variant("full.tar.gz", () => {}));
      const b = careApi(() => dst);
      expect(await b.ok("GET", base(id))).toMatchObject({ on: true, count: 1, first_at: "2026-07-01T10:01:00.000Z" });
      const image = await b.api("GET", `${base(id)}/pictures/${still.id}`);
      expect(image.rawPayload.equals(readFileSync(join(t.photoDir, still.file)))).toBe(true);
      // Its login doesn't come back, but this one had none: only a camera with a login waits for it.
      await dst.db.update(camera).set({ loginKind: "token" }).where(eq(camera.equipmentId, id));
      cam.asked.length = 0;
      await tick("2026-07-02T10:01:00Z", dst.app.timelapse);
      const [none] = await dst.db.select().from(cameraStill).where(eq(cameraStill.equipmentId, id));
      expect([cam.asked.length, none!.id]).toEqual([0, still.id]);
    } finally {
      await dst.close();
    }

    const old = await makeTestApp({ species: true, cameras });
    try {
      const older = await variant("older.tar.gz", (x) => {
        delete x.camera_stills;
        for (const c of x.cameras!) delete c.timelapse;
      });
      await restore(old, older);
      expect(await old.db.select().from(cameraStill)).toEqual([]);
      expect((await old.db.select().from(camera)).some((r) => r.timelapse)).toBe(false);
    } finally {
      await old.close();
    }
  });
});

describe("0041 camera timelapse", () => {
  const TAG = "0041_camera_timelapse";
  const statements = readFileSync(new URL(`../drizzle/${TAG}.sql`, import.meta.url), "utf8")
    .split("--> statement-breakpoint")
    .map((s) => s.trim())
    .filter(Boolean);

  it("leaves the cameras there are switched off, and pictures go with their camera", async () => {
    const latest = migrationJournal().findIndex((m) => m.tag === TAG);
    expect(latest).toBe(41);
    const rollback = new Error("rollback");
    let checked = false;
    await t.db
      .transaction(async (tx) => {
        await dropAppSchema(tx);
        await applyMigrations(tx, 0, latest - 1);
        const run = (q: ReturnType<typeof sql>) => tx.execute(q) as unknown as Promise<Record<string, any>[]>;
        const [loc] = await run(sql`INSERT INTO location (id, name) VALUES (gen_random_uuid(), 'Room') RETURNING id`);
        const [eq] = await run(sql`INSERT INTO equipment (id, location_id, kind, name, power)
          VALUES (gen_random_uuid(), ${loc!.id}, 'camera', 'Cam', 'none') RETURNING id`);
        await run(sql`INSERT INTO camera (equipment_id, url, login_kind, secret)
          VALUES (${eq!.id}, 'http://192.168.1.20/', 'token', 'x')`);

        for (const s of statements) await tx.execute(sql.raw(s));

        expect(await run(sql`SELECT url, secret, timelapse FROM camera`)).toEqual([
          { url: "http://192.168.1.20/", secret: "x", timelapse: false },
        ]);
        const still = () =>
          run(sql`INSERT INTO camera_still (equipment_id, hour_at, taken_at, file, width, height, bytes)
          VALUES (${eq!.id}, '2026-06-01T10:00:00Z', '2026-06-01T10:01:00Z', 'x', 1, 1, 1)
          ON CONFLICT DO NOTHING RETURNING id`);
        expect([(await still()).length, (await still()).length]).toEqual([1, 0]);
        await run(sql`DELETE FROM equipment WHERE id = ${eq!.id}`);
        expect(await run(sql`SELECT * FROM camera_still`)).toEqual([]);
        checked = true;
        throw rollback;
      })
      .catch((e: unknown) => {
        if (e !== rollback) throw e;
      });
    expect(checked).toBe(true);
  });
});
