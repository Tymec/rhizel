import { existsSync } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type {
  CameraSpaceView,
  CameraStorageView,
  EquipmentView,
  Message,
  Photo,
  TimelapseSummary,
} from "@rhizel/shared";
import { and, asc, eq, like, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Cameras } from "../src/cameras/service.js";
import { noteFile, stillFile } from "../src/cameras/stills.js";
import { judge } from "../src/cameras/storage.js";
import { Timelapse } from "../src/cameras/timelapse.js";
import { useClock } from "../src/clock.js";
import { activity, camera, cameraStill, cameraStillLeftover, notifyLog, photo, setting } from "../src/db/schema.js";
import { type FakeCamera, fakeCamera, testNet } from "./cameraHelpers.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";

/** The space all timelapses take together, and every way their pictures are deleted. */

const MB = 1024 * 1024;
const GB = 1024 * MB;
let t: TestApp;
let cam: FakeCamera;
let clock = new Date("2026-06-10T00:00:00Z");
let restoreClock: () => void;
let free = 100 * GB;
let unreadable = false;
const sent: Message[] = [];
const cameraStorage = {
  disk: async () => (unreadable ? null : { free, total: 200 * GB }),
  notify: async (m: Message) => sent.push(m),
};
const cameras = { net: testNet(), timing: { freshMs: 0, retryMs: 50 } };
const { api, ok, room, vessel } = careApi(() => t);

const tick = async (iso: string, on: Timelapse = t.app.timelapse) => {
  clock = new Date(iso);
  await on.tick(clock);
};
const add = async (connection: object = {}, location_id?: string): Promise<EquipmentView> =>
  ok(
    "POST",
    "/api/cameras",
    {
      location_id: location_id ?? (await room()),
      name: "Shelf cam",
      power: "none",
      whole_room: true,
      connection: { url: `${cam.origin}/snap.jpg`, login: { kind: "none" }, timelapse: true, ...connection },
    },
    201,
  );
/** A stored picture that says it is `mb` big. */
const put = async (id: string, iso: string, mb = 1) => {
  const at = new Date(iso);
  const stillId = crypto.randomUUID();
  const file = stillFile(stillId, at);
  await mkdir(dirname(join(t.photoDir, file)), { recursive: true });
  await writeFile(join(t.photoDir, file), "x");
  await t.db
    .insert(cameraStill)
    .values({ id: stillId, equipmentId: id, hourAt: at, takenAt: at, file, width: 1, height: 1, bytes: mb * MB });
  return { id: stillId, file };
};
const stills = (id: string) =>
  t.db.select().from(cameraStill).where(eq(cameraStill.equipmentId, id)).orderBy(asc(cameraStill.hourAt));
const taken = async (id: string) => (await stills(id)).map((r) => r.hourAt.toISOString().slice(5, 13));
const onDisk = (file: string) => existsSync(join(t.photoDir, file));
const storage = (): Promise<CameraStorageView> => ok("GET", "/api/cameras/storage");
const space = (id: string): Promise<CameraSpaceView> => ok("GET", `/api/equipment/${id}/camera/space`);
const freeUp = (id: string, action: string) => ok("POST", `/api/equipment/${id}/camera/space`, { action });
const summary = (id: string): Promise<TimelapseSummary> => ok("GET", `/api/equipment/${id}/camera/timelapse`);
const set = (patch: object) => ok("PATCH", "/api/settings", patch);
const leftovers = () => t.db.select().from(cameraStillLeftover);
/** As after a restart: nothing remembered in memory. */
const restarted = () => {
  const { db, config, backupLock: lock } = t.app;
  return new Timelapse({ ...cameraStorage, db, config, lock, cameras: new Cameras(db, config.photoDir, cameras) });
};

beforeAll(async () => {
  restoreClock = useClock({ now: () => new Date(clock) });
  cam = await fakeCamera();
  t = await makeTestApp({ species: true, cameras, cameraStorage });
});
afterAll(async () => {
  await t?.close();
  await cam?.close();
  restoreClock?.();
});
beforeEach(async () => {
  free = 100 * GB;
  unreadable = false;
  cam.handle = cam.jpeg;
  await t.db.delete(cameraStill);
  await t.db.delete(cameraStillLeftover);
  await t.db.update(camera).set({ timelapse: false });
  await t.db.delete(notifyLog).where(like(notifyLog.key, "camera-storage-%"));
  await t.db.delete(setting).where(eq(setting.key, "camera_storage_state"));
  await set({ timezone: "UTC", camera_storage_mb: 100, camera_storage_full: "stop", quiet_hours: null });
  sent.length = 0;
});

describe("judging", () => {
  const base = { used: 0, limit: 1000, action: "stop" as const, disk: { free: 10 * GB, total: 20 * GB }, before: null };
  it("the limit itself fits, a byte over doesn't, and the disk comes first", () => {
    expect(judge({ ...base, used: 900, need: 100 })).toBeNull();
    expect(judge({ ...base, used: 900, need: 101 })).toMatchObject({ reason: "limit", stopped: true });
    expect(judge({ ...base, used: 1000 })).toMatchObject({ reason: "limit" });
    expect(judge({ ...base, used: 2000, disk: { free: 2 * GB - 1, total: 9 * GB } })).toMatchObject({ reason: "disk" });
    expect(judge({ ...base, action: "warn", disk: { free: 0, total: 1 } })).toMatchObject({ stopped: true });
    expect([judge({ ...base, disk: { free: 2 * GB, total: 9 * GB } }), judge({ ...base, disk: null })]).toEqual([
      null,
      null,
    ]);
  });
  it("stays stopped until the picture that didn't fit does", () => {
    const before = { reason: "limit" as const, stopped: true, need: 200, since: "2026-06-10T00:00:00.000Z" };
    expect(judge({ ...base, used: 850, before })).toMatchObject({ need: 200 });
    expect(judge({ ...base, used: 800, before })).toBeNull();
  });
});

describe("at the limit, stopping", () => {
  it("takes no more, says so once, also after a restart, and goes on by itself when there is room", async () => {
    const { id } = await add();
    const old = await put(id, "2026-06-09T10:00:00Z", 60);
    await put(id, "2026-06-09T11:00:00Z", 40);
    cam.asked.length = 0;
    await tick("2026-06-10T10:01:00Z");
    // Not even asked for a picture that can't be kept.
    expect(cam.asked).toEqual([]);
    expect(await taken(id)).toEqual(["06-09T10", "06-09T11"]);
    expect(await storage()).toMatchObject({
      limit_bytes: 100 * MB,
      at_limit: "stop",
      used_bytes: 100 * MB,
      pictures: 2,
      cameras: [{ equipment_id: id, name: "Shelf cam", active: true, pictures: 2, bytes: 100 * MB }],
      disk: { free_bytes: 100 * GB, total_bytes: 200 * GB },
      state: { reason: "limit", stopped: true, since: "2026-06-10T10:01:00.000Z" },
    });
    expect(await summary(id)).toMatchObject({ next_at: null, bytes: 100 * MB, stopped: { reason: "limit" } });
    expect(sent.map((m) => [m.title, m.topic])).toEqual([["Camera storage is full", "warnings"]]);

    await tick("2026-06-10T10:02:00Z");
    await tick("2026-06-10T11:01:00Z", restarted());
    expect(sent).toHaveLength(1);
    expect((await storage()).state?.since).toBe("2026-06-10T10:01:00.000Z");

    // Room again: the next picture is taken without anyone doing anything.
    await t.db.delete(cameraStill).where(eq(cameraStill.id, old.id));
    await tick("2026-06-10T12:01:00Z");
    expect(await taken(id)).toEqual(["06-09T11", "06-10T12"]);
    expect([(await storage()).state, (await summary(id)).stopped]).toEqual([null, null]);
    // Left and reached again: told again.
    await put(id, "2026-06-09T12:00:00Z", 60);
    await tick("2026-06-10T13:01:00Z");
    expect(sent).toHaveLength(2);
  });

  it("a higher limit or another setting starts it again at once", async () => {
    const { id } = await add();
    await put(id, "2026-06-09T10:00:00Z", 100);
    await tick("2026-06-10T10:01:00Z");
    await set({ camera_storage_mb: 200 });
    expect((await storage()).state).toBeNull();
    await tick("2026-06-10T10:02:00Z");
    expect(await taken(id)).toEqual(["06-09T10", "06-10T10"]);
  });

  it("without a camera that keeps a timelapse there is nothing to tell", async () => {
    const { id } = await add({ timelapse: false });
    await put(id, "2026-06-09T10:00:00Z", 100);
    await tick("2026-06-10T10:01:00Z");
    expect([(await storage()).state, sent]).toEqual([null, []]);
  });

  it("the notice waits for the end of quiet hours, and is dropped when it is over by then", async () => {
    const { id } = await add();
    const full = await put(id, "2026-06-09T10:00:00Z", 100);
    await set({ quiet_hours: { from: "09:00", to: "11:00" } });
    await tick("2026-06-10T10:01:00Z");
    expect(sent).toEqual([]);
    await tick("2026-06-10T11:01:00Z", restarted());
    expect(sent).toHaveLength(1);

    await t.db.delete(cameraStill).where(eq(cameraStill.id, full.id));
    await tick("2026-06-10T12:01:00Z");
    await set({ quiet_hours: { from: "13:00", to: "15:00" } });
    const again = await put(id, "2026-06-09T10:00:00Z", 100);
    await tick("2026-06-10T13:01:00Z");
    await t.db.delete(cameraStill).where(eq(cameraStill.id, again.id));
    await tick("2026-06-10T14:01:00Z");
    await tick("2026-06-10T15:01:00Z");
    expect(sent).toHaveLength(1);
  });
});

describe("at the limit, making room", () => {
  it("deletes the oldest of any camera, only as many as needed, and never a photo", async () => {
    await set({ camera_storage_full: "delete_oldest" });
    const home = await room();
    const tray = (await vessel(home)).id;
    const { id } = await add({}, home);
    const other = (await add({ timelapse: false })).id;
    await tick("2026-06-08T10:01:00Z");
    const [first] = await stills(id);
    const saved: Photo = await ok(
      "POST",
      `/api/equipment/${id}/camera/timelapse/pictures/${first!.id}/save`,
      { target: { type: "vessel", id: tray } },
      201,
    );
    await t.db.delete(cameraStill);
    // The saved photo takes none of the room.
    expect((await storage()).used_bytes).toBe(0);
    const oldest = await put(other, "2026-06-07T10:00:00Z", 10);
    const kept = [await put(id, "2026-06-08T10:00:00Z", 10), await put(id, "2026-06-09T10:00:00Z", 80)];
    await tick("2026-06-10T10:01:00Z");
    expect(await stills(other)).toEqual([]);
    expect(await taken(id)).toEqual(["06-08T10", "06-09T10", "06-10T10"]);
    expect([oldest, ...kept].map((p) => onDisk(p.file))).toEqual([false, true, true]);
    const [row] = await t.db.select().from(photo).where(eq(photo.id, saved.id));
    expect([onDisk(row!.file), onDisk(row!.thumb)]).toEqual([true, true]);
    expect((await storage()).used_bytes).toBeLessThanOrEqual(100 * MB);
    expect(sent.map((m) => m.body)).toEqual(["The oldest timelapse pictures now make room for new ones."]);
    // There is room for a while now, so nothing more goes.
    await tick("2026-06-10T11:01:00Z");
    expect(await taken(id)).toHaveLength(4);
    expect(sent).toHaveLength(1);
    expect(await leftovers()).toEqual([]);
  });

  it("deletes nothing when no new picture came, nor while a backup is made", async () => {
    await set({ camera_storage_full: "delete_oldest" });
    const { id } = await add();
    await put(id, "2026-06-08T10:00:00Z", 100);
    cam.handle = (req) => req.socket.destroy();
    await tick("2026-06-10T10:01:00Z");
    expect(await taken(id)).toEqual(["06-08T10"]);
    cam.handle = cam.jpeg;
    await new Promise((r) => setTimeout(r, 80));
    await tick("2026-06-10T10:02:00Z").finally(t.app.backupLock.take("backup"));
    expect(await taken(id)).toEqual(["06-08T10"]);
    // The same tick of the scheduler a minute later.
    await tick("2026-06-10T10:03:00Z");
    expect(await taken(id)).toEqual(["06-10T10"]);
  });

  it("a limit lowered far below what there is makes room for the next picture", async () => {
    await set({ camera_storage_full: "delete_oldest" });
    const { id } = await add();
    for (const h of ["06", "07", "08", "09"]) await put(id, `2026-06-09T${h}:00:00Z`, 60);
    await tick("2026-06-10T10:01:00Z");
    expect(await taken(id)).toEqual(["06-09T09", "06-10T10"]);
  });
});

describe("at the limit, only saying so", () => {
  it("keeps taking, tells once, and not again while it hovers there", async () => {
    await set({ camera_storage_full: "warn" });
    const { id } = await add();
    await put(id, "2026-06-09T10:00:00Z", 97);
    const last = await put(id, "2026-06-09T11:00:00Z", 3);
    await tick("2026-06-10T10:01:00Z");
    expect(await taken(id)).toHaveLength(3);
    expect((await storage()).state).toMatchObject({ reason: "limit", stopped: false });
    expect((await summary(id)).stopped).toBeNull();
    // A little under the limit isn't clearly room.
    await t.db.delete(cameraStill).where(eq(cameraStill.id, last.id));
    await tick("2026-06-10T11:01:00Z");
    await put(id, "2026-06-09T11:00:00Z", 3);
    await tick("2026-06-10T12:01:00Z");
    expect(sent.map((m) => m.title)).toEqual(["Camera storage is over its limit"]);
  });
});

describe("a nearly full disk", () => {
  it.each(["stop", "delete_oldest", "warn"])(
    "stops taking whatever the setting (%s), and deletes nothing",
    async (s) => {
      await set({ camera_storage_full: s });
      const { id } = await add();
      await put(id, "2026-06-09T10:00:00Z", 100);
      free = 2 * GB - 1;
      await tick("2026-06-10T10:01:00Z");
      expect(await taken(id)).toEqual(["06-09T10"]);
      expect((await storage()).state).toMatchObject({ reason: "disk", stopped: true });
      expect(sent.map((m) => m.title)).toEqual(["The server's disk is nearly full"]);
    },
  );

  it("goes on at 2 GB, and tells again only after there was clearly room", async () => {
    const { id } = await add();
    free = GB;
    await tick("2026-06-10T10:01:00Z");
    free = 2 * GB;
    await tick("2026-06-10T11:01:00Z");
    free = GB;
    await tick("2026-06-10T12:01:00Z");
    expect(await taken(id)).toEqual(["06-10T11"]);
    expect(sent).toHaveLength(1);
    free = 3 * GB;
    await tick("2026-06-10T13:01:00Z");
    free = GB;
    await tick("2026-06-10T14:01:00Z");
    expect(sent).toHaveLength(2);
  });

  it("one that can't be read stops nothing", async () => {
    const { id } = await add();
    unreadable = true;
    await tick("2026-06-10T10:01:00Z");
    expect(await taken(id)).toEqual(["06-10T10"]);
    expect((await storage()).disk).toBeNull();
  });
});

describe("freeing up space", () => {
  const seed = async (id: string) => {
    // Berlin is two hours ahead: 22:00 is the next day there.
    await set({ timezone: "Europe/Berlin", camera_storage_mb: 1024 });
    clock = new Date("2026-06-10T12:00:00Z");
    return {
      old: await put(id, "2026-05-10T10:00:00Z", 1),
      oldNight: await put(id, "2026-05-10T21:00:00Z", 2),
      edge: await put(id, "2026-05-10T22:00:00Z", 3),
      edgeNoon: await put(id, "2026-05-11T10:00:00Z", 4),
      today: await put(id, "2026-06-10T10:00:00Z", 5),
    };
  };
  it.each([
    ["keep_daily", { pictures: 2, bytes: 5 * MB }, ["old", "edgeNoon", "today"]],
    ["older_than_30", { pictures: 2, bytes: 3 * MB }, ["edge", "edgeNoon", "today"]],
    ["all", { pictures: 5, bytes: 15 * MB }, []],
  ] as const)("%s frees what it said it would, of that camera only", async (action, frees, left) => {
    const { id } = await add();
    const other = (await add()).id;
    const p = await seed(id);
    const theirs = await put(other, "2026-01-01T10:00:00Z");
    const before = await space(id);
    expect(before).toMatchObject({ pictures: 5, bytes: 15 * MB });
    expect(before.frees[action]).toEqual(frees);
    expect(await freeUp(id, action)).toEqual(frees);
    expect((await stills(id)).map((r) => r.id)).toEqual(left.map((k) => p[k].id));
    for (const [k, v] of Object.entries(p))
      expect([k, onDisk(v.file)]).toEqual([k, (left as readonly string[]).includes(k)]);
    expect([onDisk(theirs.file), (await stills(other)).length, await leftovers()]).toEqual([true, 1, []]);
    const mine = and(eq(activity.action, "equipment.free_space"), sql`${activity.data} @> ${JSON.stringify(frees)}`);
    const entries = await t.db.select().from(activity).where(mine);
    expect(entries.map((e) => e.data)).toEqual([{ action, ...frees }]);
    // Nothing left to free: no entry.
    const n = (await t.db.select().from(activity)).length;
    expect(await freeUp(id, action)).toEqual({ pictures: 0, bytes: 0 });
    expect((await t.db.select().from(activity)).length).toBe(n);
  });

  it("starts the timelapse again at once", async () => {
    const { id } = await add();
    await put(id, "2026-06-09T10:00:00Z", 100);
    await tick("2026-06-10T10:01:00Z");
    expect((await storage()).state).not.toBeNull();
    await freeUp(id, "all");
    expect((await storage()).state).toBeNull();
    await tick("2026-06-10T10:02:00Z");
    expect(await taken(id)).toEqual(["06-10T10"]);
  });

  it("is refused during a backup or restore, for what isn't a camera, and for an unknown action", async () => {
    const { id } = await add();
    const p = await put(id, "2026-06-09T10:00:00Z");
    for (const job of ["backup", "restore"] as const) {
      const release = t.app.backupLock.take(job);
      const res = await api("POST", `/api/equipment/${id}/camera/space`, { action: "all" }).finally(release);
      expect([job, [409, 503].includes(res.statusCode)]).toEqual([job, true]);
    }
    expect([await taken(id), onDisk(p.file)]).toEqual([["06-09T10"], true]);
    const fan = await ok("POST", "/api/equipment", { location_id: await room(), kind: "fan", name: "Fan" }, 201);
    expect(
      (await api("POST", `/api/equipment/${fan.id}/camera/space`, { action: "all" })).statusCode,
    ).toBeGreaterThanOrEqual(400);
    expect((await api("POST", `/api/equipment/${id}/camera/space`, { action: "photos" })).statusCode).toBe(400);
  });

  it("two at once count each picture once", async () => {
    const { id } = await add();
    await put(id, "2026-06-09T10:00:00Z");
    const done = await Promise.all([freeUp(id, "all"), freeUp(id, "all")]);
    expect(done.reduce((n, d) => n + d.pictures, 0)).toBe(1);
  });
});

describe("a crash midway", () => {
  it("after the file but before its row: the next tick removes the file", async () => {
    const { id } = await add();
    const lost = stillFile(crypto.randomUUID(), new Date("2026-06-09T10:00:00Z"));
    await noteFile(t.db, lost);
    await mkdir(dirname(join(t.photoDir, lost)), { recursive: true });
    await writeFile(join(t.photoDir, lost), "x");
    await tick("2026-06-10T03:00:00Z", restarted());
    expect([onDisk(lost), await leftovers(), await stills(id)]).toEqual([false, [], []]);
  });

  it("after the rows but before their files: the next tick removes them, once no backup is made", async () => {
    const { id } = await add();
    const p = await put(id, "2026-06-09T10:00:00Z");
    // What a deletion leaves at its commit.
    await t.db.delete(cameraStill).where(eq(cameraStill.id, p.id));
    await noteFile(t.db, p.file);
    await tick("2026-06-10T03:00:00Z").finally(t.app.backupLock.take("backup"));
    expect([onDisk(p.file), (await leftovers()).length]).toEqual([true, 1]);
    await tick("2026-06-10T03:01:00Z");
    expect([onDisk(p.file), await leftovers()]).toEqual([false, []]);
  });

  it("a row that can't be stored leaves no file, and makes no room", async () => {
    await set({ camera_storage_full: "delete_oldest" });
    const { id } = await add();
    const old = await put(id, "2026-06-08T10:00:00Z", 100);
    await t.db.execute(sql`CREATE FUNCTION still_fail() RETURNS trigger LANGUAGE plpgsql AS
      $$ BEGIN RAISE EXCEPTION 'no'; END $$`);
    await t.db.execute(
      sql`CREATE TRIGGER still_fail BEFORE INSERT ON camera_still FOR EACH ROW EXECUTE FUNCTION still_fail()`,
    );
    await expect(tick("2026-06-10T10:01:00Z")).rejects.toThrow();
    await t.db.execute(sql`DROP TRIGGER still_fail ON camera_still`);
    expect([await taken(id), onDisk(old.file), (await leftovers()).length]).toEqual([["06-08T10"], true, 1]);
    const [noted] = await leftovers();
    expect(onDisk(noted!.file)).toBe(true);
    await tick("2026-06-10T10:30:00Z");
    expect([onDisk(noted!.file), await leftovers()]).toEqual([false, []]);
  });

  it("a noted file that a picture has, that is gone, or that isn't a timelapse picture is only struck off", async () => {
    const { id } = await add();
    const p = await put(id, "2026-06-09T10:00:00Z");
    const gone = stillFile(crypto.randomUUID(), new Date("2026-06-09T10:00:00Z"));
    const other = "2026/06/a-photo.jpg";
    await mkdir(dirname(join(t.photoDir, other)), { recursive: true });
    await writeFile(join(t.photoDir, other), "x");
    for (const f of [p.file, gone, other]) await noteFile(t.db, f);
    await tick("2026-06-10T03:00:00Z");
    expect([onDisk(p.file), onDisk(other), await leftovers()]).toEqual([true, true, []]);
    await rm(join(t.photoDir, other));
  });
});
