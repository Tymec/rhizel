import { existsSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { CAMERA_OPTION_DEFAULTS, type CameraDetail, type EquipmentView, type TimelapseSummary } from "@rhizel/shared";
import { asc, desc, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { USER, withActor } from "../src/activity/context.js";
import { writeBackup } from "../src/backup/archive.js";
import { restoreBackup } from "../src/backup/restore.js";
import { stillFile } from "../src/cameras/stills.js";
import { Timelapse } from "../src/cameras/timelapse.js";
import { useClock } from "../src/clock.js";
import { applyMigrations, currentMigration, dropAppSchema, migrationJournal } from "../src/db/migrate.js";
import { activity, camera, cameraStill, cameraStillLeftover, equipment, notifyLog } from "../src/db/schema.js";
import { readTarGz, sink, writeTarGz } from "./backupHelpers.js";
import { type FakeCamera, fakeCamera, testNet } from "./cameraHelpers.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, ROOMY, type TestApp } from "./helpers.js";
import { makeKey, mcpClient } from "./mcpClient.js";

/** What each camera shows and keeps, and what of it a backup holds. */

const OPTIONS = {
  show_every_s: 2,
  save_pictures: true,
  timelapse: true,
  timelapse_every_min: 180,
  keep_days: 30,
  then_daily: false,
  in_backups: true,
  timelapse_link: "https://cam.lan/films?key=page-secret",
};
const LATEST = migrationJournal().length - 1;
let t: TestApp;
let cam: FakeCamera;
let work: string;
let clock = new Date("2026-06-10T00:00:00Z");
let restoreClock: () => void;
const cameras = { net: testNet(), timing: { retryMs: 50 } };
const { api, ok, room, vessel } = careApi(() => t);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const add = async (options: object = {}, location_id?: string): Promise<EquipmentView> => {
  const made = await ok(
    "POST",
    "/api/cameras",
    {
      location_id: location_id ?? (await room()),
      name: "Shelf cam",
      power: "none",
      whole_room: true,
      connection: { url: `${cam.origin}/snap.jpg`, login: { kind: "none" }, ...options },
    },
    201,
  );
  cam.asked.length = 0;
  return made;
};
const detail = (id: string): Promise<CameraDetail> => ok("GET", `/api/equipment/${id}/camera`);
const patch = (id: string, p: object) => ok("PATCH", `/api/equipment/${id}/camera`, p);
const tick = async (iso: string, on: Timelapse = t.app.timelapse) => {
  clock = new Date(iso);
  // As if a day had passed for the camera's shared picture too.
  for (const { id } of await t.db.select({ id: equipment.id }).from(equipment)) t.app.cameras.forget(id);
  await on.tick(clock);
};
const put = async (id: string, iso: string) => {
  const at = new Date(iso);
  const stillId = crypto.randomUUID();
  const file = stillFile(stillId, at);
  await mkdir(dirname(join(t.photoDir, file)), { recursive: true });
  await writeFile(join(t.photoDir, file), "x");
  await t.db
    .insert(cameraStill)
    .values({ id: stillId, equipmentId: id, hourAt: at, takenAt: at, file, width: 1, height: 1, bytes: 1 });
  return { id: stillId, file };
};
const taken = async (id: string, on: TestApp = t) =>
  (await on.db.select().from(cameraStill).where(eq(cameraStill.equipmentId, id)).orderBy(asc(cameraStill.hourAt))).map(
    (r) => r.hourAt.toISOString().slice(5, 13),
  );
const newest = async (id: string) => {
  const rows = await t.db.select().from(activity).where(eq(activity.targetId, id)).orderBy(desc(activity.id));
  return rows;
};

beforeAll(async () => {
  restoreClock = useClock({ now: () => new Date(clock) });
  cam = await fakeCamera();
  work = await mkdtemp(join(tmpdir(), "rhizel-cam-options-"));
  t = await makeTestApp({ species: true, cameras });
});
afterAll(async () => {
  await t?.close();
  await cam?.close();
  restoreClock?.();
  if (work) await rm(work, { recursive: true, force: true });
});
beforeEach(async () => {
  cam.asked.length = 0;
  await t.db.update(camera).set({ timelapse: false });
  await ok("PATCH", "/api/settings", { timezone: "UTC" });
});

describe("a camera's options", () => {
  it("start as a camera that only shows, or as given, and each changes alone", async () => {
    const plain = await add();
    const { timelapse_link: _, ...shown } = CAMERA_OPTION_DEFAULTS;
    expect(plain.camera).toMatchObject(shown);
    expect(await detail(plain.id)).toMatchObject(CAMERA_OPTION_DEFAULTS);
    const { id } = await add(OPTIONS);
    expect(await detail(id)).toMatchObject(OPTIONS);
    expect(await patch(id, { keep_days: 365 })).toMatchObject({ ...OPTIONS, keep_days: 365 });
    expect(await patch(id, { timelapse_link: null })).toMatchObject({
      ...OPTIONS,
      keep_days: 365,
      timelapse_link: null,
    });
    // A new address keeps them.
    await ok("PUT", `/api/equipment/${id}/camera`, { url: `${cam.origin}/b.jpg`, login: { kind: "none" } });
    expect(await detail(id)).toMatchObject({ ...OPTIONS, keep_days: 365, timelapse_link: null });
    // Nothing of this asks the camera, but the new address once.
    expect(cam.asked.map((a) => a.url)).toEqual(["/b.jpg"]);
    for (const bad of [
      {},
      { show_every_s: 1 },
      { show_every_s: 3601 },
      { timelapse_every_min: 9 },
      { keep_days: 0 },
      { timelapse_link: "javascript:alert(1)" },
      { timelapse_link: "http://me:pw@cam.lan/" },
    ])
      expect([bad, (await api("PATCH", `/api/equipment/${id}/camera`, bad)).statusCode]).toEqual([bad, 400]);
  });

  it("are in Activity when they change, without the page's address", async () => {
    const { id } = await add();
    await patch(id, { keep_days: 30, timelapse_link: OPTIONS.timelapse_link, show_every_s: 5 });
    await patch(id, { keep_days: 30 });
    const entries = (await newest(id)).filter((e) => e.action === "equipment.camera_options");
    expect(entries.map((e) => e.data)).toEqual([{ changes: { keep_days: [90, 30], timelapse_link: [false, true] } }]);
    expect(JSON.stringify(await t.db.select().from(activity))).not.toContain("page-secret");
    // Only the camera's own page in the app gets it: not the equipment views, which assistants read too.
    expect(await detail(id)).toMatchObject({ timelapse_link: OPTIONS.timelapse_link });
    expect((await api("GET", `/api/equipment/${id}`)).body).not.toContain("page-secret");
  });

  it("saving is refused while it is off, for the app and the assistant, but a timelapse picture can be saved", async () => {
    const home = await room();
    const target = { type: "vessel", id: (await vessel(home)).id };
    const { id } = await add({ timelapse: true }, home);
    const { frame } = await ok("GET", `/api/equipment/${id}/camera/live`);
    const save = () => api("POST", `/api/equipment/${id}/camera/save`, { frame: frame.id, target });
    const refused = await save();
    expect([refused.statusCode, refused.json().error.message]).toEqual([
      409,
      "Saving pictures is switched off for this camera. Switch it on in the camera's options",
    ]);
    const c = await mcpClient(t, (await makeKey(t, "Helper")).token);
    try {
      cam.asked.length = 0;
      const args = { camera_id: id, vessel_id: target.id, reason: "Asked for" };
      const res = await c.callTool({ name: "save_camera_picture", arguments: args });
      expect([res.isError, JSON.stringify(res)]).toEqual([true, expect.stringContaining("switched off")]);
      expect(cam.asked).toEqual([]);
      const { tools } = await c.listTools();
      expect(JSON.stringify(tools.map((x) => x.inputSchema.properties))).not.toMatch(
        /"(show_every_s|save_pictures|timelapse\w*|keep_days|in_backups|camera_storage\w*)"/,
      );
    } finally {
      await c.close();
    }
    await tick("2026-06-10T10:01:00Z");
    const [still] = await t.db.select().from(cameraStill).where(eq(cameraStill.equipmentId, id));
    await ok("POST", `/api/equipment/${id}/camera/timelapse/pictures/${still!.id}/save`, { target }, 201);
  });
});

describe("the show interval", () => {
  const look = (id: string) => ok("GET", `/api/equipment/${id}/camera/live`);
  it("decides how old a shared picture may be", async () => {
    const fast = await add({ show_every_s: 2 });
    const slow = await add({ show_every_s: 60 });
    for (const { id } of [fast, slow]) t.app.cameras.forget(id);
    for (const { id } of [fast, slow]) await look(id);
    await look(fast.id);
    expect(cam.asked).toHaveLength(2);
    // Asked again two seconds later, less what the request takes.
    await sleep(1_300);
    await look(fast.id);
    expect(cam.asked).toHaveLength(3);
    await look(slow.id);
    expect(cam.asked).toHaveLength(3);
    // Try now always gets a new one.
    await sleep(3_000);
    await ok("POST", `/api/equipment/${slow.id}/camera/try`);
    expect(cam.asked).toHaveLength(4);
  });

  it("a picture is the current one until the next is due", async () => {
    const { id } = await add({ show_every_s: 600 });
    clock = new Date("2026-06-10T10:00:00Z");
    t.app.cameras.forget(id);
    await look(id);
    clock = new Date("2026-06-10T10:09:00Z");
    expect((await look(id)).frame.current).toBe(true);
    clock = new Date("2026-06-10T10:11:00Z");
    expect((await look(id)).frame.current).toBe(false);
  });
});

describe("the timelapse interval", () => {
  it("takes one a slot, and never two after a change", async () => {
    const { id } = await add({ timelapse: true, timelapse_every_min: 10 });
    for (const m of ["00", "01", "05", "10", "15", "29"]) await tick(`2026-06-10T12:${m}:30Z`);
    const all = await t.db.select().from(cameraStill).where(eq(cameraStill.equipmentId, id));
    expect(all.map((r) => r.hourAt.toISOString().slice(11, 16)).sort()).toEqual(["12:00", "12:10", "12:20"]);
    await patch(id, { timelapse_every_min: 60 });
    await tick("2026-06-10T12:19:00Z");
    expect(await taken(id)).toHaveLength(3);
    // Once a day: today has pictures, tomorrow gets one.
    await patch(id, { timelapse_every_min: 1440 });
    await tick("2026-06-10T13:00:00Z");
    expect(await taken(id)).toHaveLength(3);
    for (const h of ["09", "12", "13", "15"]) await tick(`2026-06-11T${h}:01:00Z`);
    expect((await taken(id)).slice(3)).toEqual(["06-11T12"]);
    const s: TimelapseSummary = await ok("GET", `/api/equipment/${id}/camera/timelapse`);
    expect(s.next_at).toBe("2026-06-12T12:00:00.000Z");
  });

  it("once a day follows local noon over a clock change, and the light", async () => {
    await ok("PATCH", "/api/settings", { timezone: "Europe/Berlin" });
    const home = await room();
    const { id } = await add({ timelapse: true, timelapse_every_min: 1440 }, home);
    for (const day of ["28", "29"])
      for (const h of ["09", "10", "11", "12", "13"]) await tick(`2026-03-${day}T${h}:01:00Z`);
    expect(await taken(id)).toEqual(["03-28T11", "03-29T10"]);
    // The light is off at noon: the hour nearest it, 18:00 local.
    const light = { location_id: home, kind: "light", name: "Lamp", watts: 5, whole_room: true };
    await ok("POST", "/api/equipment", { ...light, on_at: "18:00", off_at: "23:00" }, 201);
    for (const h of ["10", "16", "17"]) await tick(`2026-04-02T${h}:01:00Z`);
    expect((await taken(id)).slice(2)).toEqual(["04-02T16"]);
  });

  it("every camera keeps its own days, then one a day or none", async () => {
    const daily = (await add({ keep_days: 30 })).id;
    const none = (await add({ keep_days: 30, then_daily: false })).id;
    const long = (await add()).id;
    const files: Record<string, string[]> = {};
    for (const id of [daily, none, long]) {
      files[id] = [];
      for (const at of ["2026-05-10T10", "2026-05-10T12", "2026-05-11T10", "2026-05-11T12"])
        files[id].push((await put(id, `${at}:00:00Z`)).file);
    }
    const { db, config, backupLock: lock } = t.app;
    // 30 days back from 10 June is 11 May: that day is still whole.
    await tick("2026-06-10T03:00:00Z", new Timelapse({ ...ROOMY, db, config, lock, cameras: t.app.cameras }));
    expect(await taken(daily)).toEqual(["05-10T12", "05-11T10", "05-11T12"]);
    expect(await taken(none)).toEqual(["05-11T10", "05-11T12"]);
    expect(await taken(long)).toHaveLength(4);
    const there = (id: string) => files[id]!.map((f) => existsSync(join(t.photoDir, f)));
    expect([there(daily), there(none)]).toEqual([
      [false, true, true, true],
      [false, false, true, true],
    ]);
  });
});

describe("a backup", () => {
  const restore = (to: TestApp, file: string) =>
    withActor(USER, () => restoreBackup(to.db, to.app.config, to.app.backupLock, file));
  type Tables = Record<string, Record<string, unknown>[]>;
  /** A backup of `t` as it is now, changed by `edit`. */
  const backup = async (name: string, edit: (tables: Tables, manifest: Record<string, unknown>) => void = () => {}) => {
    const out = sink();
    await writeBackup(t.db, t.app.config, out.stream);
    const entries = await readTarGz(out.bytes());
    const manifest = JSON.parse(entries[0]!.data.toString());
    const data = JSON.parse(entries[1]!.data.toString());
    edit(data.tables, manifest);
    entries[0]!.data = Buffer.from(JSON.stringify(manifest));
    entries[1]!.data = Buffer.from(JSON.stringify(data));
    const file = join(work, name);
    await writeFile(file, await writeTarGz(entries.map((e) => ({ name: e.name, data: e.data }))));
    return { file, names: entries.map((e) => e.name), tables: data.tables as Tables };
  };

  it("leaves out the timelapse of a camera that wants it so, and restores the rest whole", async () => {
    const inside = (await add(OPTIONS)).id;
    const outside = (await add({ timelapse: true })).id;
    const a = await put(inside, "2026-06-09T10:00:00Z");
    const b = await put(outside, "2026-06-09T10:00:00Z");
    const made = await backup("some.tar.gz");
    expect(made.names.some((n) => n.endsWith(a.file))).toBe(true);
    expect(made.names.some((n) => n.endsWith(b.file))).toBe(false);
    const rows = made.tables.camera_stills!.map((r) => r.id);
    expect([rows.includes(a.id), rows.includes(b.id)]).toEqual([true, false]);
    // The export is a copy of all data, as before.
    const { tables } = await ok("GET", "/api/export.json");
    expect(tables.camera_stills.map((r: { id: string }) => r.id)).toEqual(expect.arrayContaining([a.id, b.id]));

    const dst = await makeTestApp({ species: true, cameras });
    try {
      await restore(dst, made.file);
      const d = careApi(() => dst);
      expect(await d.ok("GET", `/api/equipment/${inside}/camera`)).toMatchObject(OPTIONS);
      expect(await d.ok("GET", `/api/equipment/${inside}/camera/timelapse`)).toMatchObject({ count: 1 });
      expect(await d.ok("GET", `/api/equipment/${outside}/camera/timelapse`)).toMatchObject({ on: true, count: 0 });
      const photos = dst.photoDir;
      expect([existsSync(join(photos, a.file)), existsSync(join(photos, b.file))]).toEqual([true, false]);
      // It goes on taking them, and nothing is left over.
      await tick("2026-06-10T10:01:00Z", dst.app.timelapse);
      expect(await taken(outside, dst)).toEqual(["06-10T10"]);
      expect(await dst.db.select().from(cameraStillLeftover)).toEqual([]);
    } finally {
      await dst.close();
    }
  });

  it("with an option out of its limits, or a page link that isn't one, is refused", async () => {
    const { id } = await add(OPTIONS);
    const dst = await makeTestApp({ species: true, cameras });
    for (const bad of [{ timelapse_link: "javascript:alert(1)" }, { show_every_s: 0 }, { keep_days: 99999 }]) {
      const { file } = await backup("bad.tar.gz", (x) => {
        Object.assign(x.cameras!.find((c) => c.equipment_id === id)!, bad);
      });
      await expect(restore(dst, file), JSON.stringify(bad)).rejects.toThrow("(cameras)");
    }
    await dst.close();
  });

  it("from before the options restores its cameras as they were: saving and backups on", async () => {
    const { id } = await add({ timelapse: true, in_backups: true });
    const still = await put(id, "2026-06-09T10:00:00Z");
    const { file } = await backup("older.tar.gz", (x, manifest) => {
      manifest.migration = 41;
      const NEW = ["show_every_s", "save_pictures", "timelapse_every_min", "keep_days", "then_daily", "in_backups"];
      for (const c of x.cameras!) for (const k of [...NEW, "timelapse_link", "live_url"]) delete c[k];
      x.settings = x.settings!.filter((r) => !String(r.key).startsWith("camera_storage"));
    });
    const dst = await makeTestApp({ species: true, cameras });
    try {
      // Notices this instance sent stay, whatever migration the backup is from.
      await dst.db.insert(notifyLog).values({ key: "kept-notice", state: "sent", updatedAt: clock });
      await restore(dst, file);
      expect(await currentMigration(dst.db)).toBe(LATEST);
      const d = careApi(() => dst);
      expect(await d.ok("GET", `/api/equipment/${id}/camera`)).toMatchObject({
        ...CAMERA_OPTION_DEFAULTS,
        timelapse: true,
        save_pictures: true,
        in_backups: true,
      });
      expect(await d.ok("GET", "/api/settings")).toMatchObject({
        camera_storage_mb: 1024,
        camera_storage_full: "stop",
      });
      const stills = await dst.db.select().from(cameraStill).where(eq(cameraStill.id, still.id));
      expect(stills).toHaveLength(1);
      expect((await dst.db.select().from(notifyLog)).map((r) => r.key)).toContain("kept-notice");
    } finally {
      await dst.close();
    }
  });
});

describe("0042 camera options", () => {
  const TAG = "0042_camera_options";
  const statements = readFileSync(new URL(`../drizzle/${TAG}.sql`, import.meta.url), "utf8")
    .split("--> statement-breakpoint")
    .map((s) => s.trim())
    .filter(Boolean);

  it("keeps saving and backups on for the cameras there are, off for new ones, and every picture", async () => {
    const at = migrationJournal().findIndex((m) => m.tag === TAG);
    expect(at).toBe(42);
    const rollback = new Error("rollback");
    let checked = false;
    await t.db
      .transaction(async (tx) => {
        await dropAppSchema(tx);
        await applyMigrations(tx, 0, at - 1);
        const run = (q: ReturnType<typeof sql>) => tx.execute(q) as unknown as Promise<Record<string, any>[]>;
        const [loc] = await run(sql`INSERT INTO location (id, name) VALUES (gen_random_uuid(), 'Room') RETURNING id`);
        const connect = async (name: string) => {
          const [eq] = await run(sql`INSERT INTO equipment (id, location_id, kind, name, power)
            VALUES (gen_random_uuid(), ${loc!.id}, 'camera', ${name}, 'none') RETURNING id`);
          await run(sql`INSERT INTO camera (equipment_id, url, login_kind)
            VALUES (${eq!.id}, 'http://192.168.1.20/', 'none')`);
          return eq!.id;
        };
        const old = await connect("Old");
        await run(sql`INSERT INTO camera_still (equipment_id, hour_at, taken_at, file, width, height, bytes)
          VALUES (${old}, '2026-06-01T10:00:00Z', '2026-06-01T10:01:00Z', 'x', 1, 1, 1)`);
        for (const s of statements) await tx.execute(sql.raw(s));
        const fresh = await connect("New");
        const cams = await run(sql`SELECT equipment_id AS id, save_pictures, in_backups, show_every_s,
          timelapse_every_min, keep_days, then_daily, timelapse_link FROM camera`);
        const rest = {
          show_every_s: 5,
          timelapse_every_min: 60,
          keep_days: 90,
          then_daily: true,
          timelapse_link: null,
        };
        expect(cams.find((c) => c.id === old)).toEqual({ id: old, save_pictures: true, in_backups: true, ...rest });
        expect(cams.find((c) => c.id === fresh)).toEqual({
          id: fresh,
          save_pictures: false,
          in_backups: false,
          ...rest,
        });
        expect(await run(sql`SELECT equipment_id AS id FROM camera_still`)).toEqual([{ id: old }]);
        checked = true;
        throw rollback;
      })
      .catch((e: unknown) => {
        if (e !== rollback) throw e;
      });
    expect(checked).toBe(true);
  });
});
