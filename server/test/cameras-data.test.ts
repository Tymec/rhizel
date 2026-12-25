import { readFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { CAMERA_OPTION_DEFAULTS, type CameraLive, type EquipmentView } from "@rhizel/shared";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { USER, withActor } from "../src/activity/context.js";
import { writeBackup } from "../src/backup/archive.js";
import { restoreBackup } from "../src/backup/restore.js";
import { applyMigrations, dropAppSchema, migrationJournal } from "../src/db/migrate.js";
import { activity, camera } from "../src/db/schema.js";
import { readTarGz, sink, writeTarGz } from "./backupHelpers.js";
import { type FakeCamera, fakeCamera, testNet } from "./cameraHelpers.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";
import { makeKey, mcpClient } from "./mcpClient.js";

/** A camera's secret stays in its row: the export, the backup, Activity and the assistant never have it. */

const SECRET = "Zx9-very-secret-word";
const USERNAME = "camera-viewer-name";
const LOGIN = { kind: "password", username: USERNAME, password: SECRET };
const PATH = "/snap-path-only-the-app-knows.jpg";
const basic = Buffer.from(`${USERNAME}:${SECRET}`).toString("base64");
const FRESH = 40;

let t: TestApp;
let cam: FakeCamera;
let c: Client;
let work: string;
let made: EquipmentView;
let tray: string;
let home: string;
const { api, ok, room, vessel } = careApi(() => t);
const cameras = { net: testNet(), timing: { freshMs: FRESH, retryMs: 60_000 } };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const locked: FakeCamera["handle"] = (req, res) =>
  req.headers.authorization === `Basic ${basic}`
    ? cam.jpeg(req, res)
    : res.writeHead(401, { "www-authenticate": 'Basic realm="cam"' }).end();
const refusing: FakeCamera["handle"] = (_req, res) =>
  res.writeHead(401, { "www-authenticate": 'Basic realm="cam"' }).end();

/** The secret in any form it is sent or stored in. */
const leaks = (text: string) => [SECRET, USERNAME, basic].filter((s) => text.includes(s));
const call = async (name: string, args: Record<string, unknown>) => {
  const res = await c.callTool({ name, arguments: args });
  return { isError: !!res.isError, text: (res.content as { text: string }[])[0]!.text, all: JSON.stringify(res) };
};

beforeAll(async () => {
  cam = await fakeCamera();
  t = await makeTestApp({ species: true, cameras });
  work = await mkdtemp(join(tmpdir(), "rhizel-cam-backup-"));
  c = await mcpClient(t, (await makeKey(t, "Helper")).token);
  cam.handle = locked;
  home = await room();
  tray = (await vessel(home)).id;
  made = await ok(
    "POST",
    "/api/cameras",
    {
      location_id: home,
      name: "Tray camera",
      power: "none",
      serves: [{ type: "vessel", id: tray }],
      connection: { url: `${cam.origin}${PATH}`, login: LOGIN, save_pictures: true },
    },
    201,
  );
});
afterAll(async () => {
  await c?.close();
  await t?.close();
  await cam?.close();
  if (work) await rm(work, { recursive: true, force: true });
});
beforeEach(() => {
  cam.handle = locked;
  cam.asked.length = 0;
});

describe("the secret", () => {
  it("is in no answer, export, backup or Activity entry", async () => {
    const id = made.id;
    const conn = { url: `${cam.origin}${PATH}`, login: LOGIN };
    await ok("PUT", `/api/equipment/${id}/camera`, conn);
    const { frame }: CameraLive = await ok("GET", `/api/equipment/${id}/camera/live`);
    const bodies: [string, string][] = [["create", JSON.stringify(made)]];
    const add = async (...[method, path, body]: Parameters<typeof api>) => {
      const res = await api(method, path, body);
      bodies.push([`${method} ${path} ${res.statusCode}`, res.body + JSON.stringify(res.headers)]);
    };
    await add("GET", `/api/equipment/${id}/camera`);
    await add("GET", `/api/equipment/${id}/camera/live`);
    await add("POST", `/api/equipment/${id}/camera/try`);
    await add("GET", `/api/equipment/${id}`);
    await add("GET", "/api/equipment");
    await add("PATCH", `/api/equipment/${id}`, { notes: "Above the tray" });
    await add("POST", `/api/equipment/${id}/camera/save`, { frame: frame!.id, target: { type: "vessel", id: tray } });
    cam.handle = refusing;
    await add("POST", "/api/cameras/test", conn);
    await add("PUT", `/api/equipment/${id}/camera`, conn);
    cam.handle = (req) => req.socket.destroy();
    await add("POST", "/api/cameras/test", conn);
    await add("GET", "/api/activity?limit=100");
    await add("GET", "/api/export.json");
    await add("GET", "/api/export/cameras.csv");
    await add("GET", "/api/export/equipment.csv");
    for (const [what, text] of bodies) expect([what, leaks(text)]).toEqual([what, []]);

    // Activity doesn't have the address either.
    const log = JSON.stringify(await t.db.select().from(activity));
    expect(log).toContain("equipment.connect");
    expect([leaks(log), log.includes(PATH)]).toEqual([[], false]);

    const out = sink();
    await writeBackup(t.db, t.app.config, out.stream);
    for (const e of await readTarGz(out.bytes()))
      expect([e.name, leaks(e.data.toString("latin1"))]).toEqual([e.name, []]);
  });

  it("the export and the backup keep the address and which login it had", async () => {
    const { tables } = await ok("GET", "/api/export.json");
    expect(tables.cameras).toMatchObject([
      { equipment_id: made.id, url: `${cam.origin}${PATH}`, login_kind: "password", username: null, secret: null },
    ]);
  });
});

describe("the live video address", () => {
  const LIVE = "/live-path-77";
  it("is in the export and backup like the picture address, never in Activity, equipment or the assistant", async () => {
    await t.db.update(camera).set({ liveUrl: `${cam.origin}${LIVE}` });
    const { tables } = await ok("GET", "/api/export.json");
    expect(tables.cameras).toMatchObject([{ live_url: `${cam.origin}${LIVE}` }]);
    const list = await call("list_equipment", { location_id: home });
    const shown = [
      list.all,
      JSON.stringify(await ok("GET", `/api/equipment/${made.id}`)),
      JSON.stringify(await ok("GET", "/api/activity?limit=100")),
    ];
    expect(shown.map((x) => x.includes(LIVE))).toEqual([false, false, false]);
    await t.db.update(camera).set({ liveUrl: null });
  });
});

describe("the assistant", () => {
  it("sees how a camera is and what it looks at, never its address", async () => {
    const list = await call("list_equipment", { location_id: home });
    const [row] = JSON.parse(list.text);
    expect(row).toMatchObject({ id: made.id, kind: "camera", serves: [{ type: "vessel", id: tray }] });
    const { timelapse_link: _, ...shown } = CAMERA_OPTION_DEFAULTS;
    expect(row.camera).toEqual({
      state: expect.any(String),
      error: null,
      last_picture_at: expect.any(String),
      ...shown,
      save_pictures: true,
    });
    expect([leaks(list.all), list.all.includes(PATH), list.all.includes(String(cam.port))]).toEqual([[], false, false]);
    expect(cam.asked).toEqual([]);
  });

  it("can't set or change a connection", async () => {
    const connection = { url: `${cam.origin}/evil.jpg`, login: { kind: "none" } };
    const extra = { connection, url: connection.url, login: connection.login, camera: connection };
    await call("update_equipment", { id: made.id, equipment_id: made.id, name: "Tray camera", ...extra });
    await call("add_equipment", { location_id: home, kind: "camera", name: "Second", reason: "Asked for", ...extra });
    const rows = await t.db.select().from(camera);
    expect(rows.map((r) => [r.equipmentId, r.url, r.secret])).toEqual([[made.id, `${cam.origin}${PATH}`, SECRET]]);
    expect(cam.asked).toEqual([]);
    const { tools } = await c.listTools();
    const inputs = JSON.stringify(tools.map((x) => x.inputSchema.properties));
    expect(inputs).not.toMatch(/"(connection|login|password|secret)"/);
  });

  it("saves a fresh picture on what the camera looks at", async () => {
    await sleep(FRESH + 20);
    const args = { camera_id: made.id, vessel_id: tray, caption: "Day 3", reason: "Asked for" };
    const res = await call("save_camera_picture", args);
    expect(res.isError, res.text).toBe(false);
    expect(JSON.parse(res.text)).toMatchObject({ caption: "Day 3", owner: { type: "vessel", id: tray } });
    expect(cam.asked).toHaveLength(2);
    expect([leaks(res.all), res.all.includes(PATH)]).toEqual([[], false]);
    const [entry] = (await ok("GET", "/api/activity?limit=1")).entries;
    expect(entry).toMatchObject({ action: "photo.add", reason: { text: "Asked for" } });

    const other = (await vessel(home)).id;
    expect(await call("save_camera_picture", { ...args, vessel_id: other })).toMatchObject({
      isError: true,
      text: "The camera doesn't look at that",
    });
    expect((await call("save_camera_picture", { ...args, plant_id: tray })).isError).toBe(true);
    expect((await call("save_camera_picture", { camera_id: made.id })).isError).toBe(true);
  });

  it("asks a refused camera once, and a database error on the way says nothing of the login", async () => {
    const args = { camera_id: made.id, vessel_id: tray, reason: "Asked for" };
    await t.db.execute(sql`CREATE FUNCTION cam_fail() RETURNS trigger LANGUAGE plpgsql AS
      $$ BEGIN RAISE EXCEPTION 'no'; END $$`);
    await t.db.execute(sql`CREATE TRIGGER cam_fail BEFORE UPDATE ON camera FOR EACH ROW EXECUTE FUNCTION cam_fail()`);
    await sleep(FRESH + 20);
    cam.handle = refusing;
    const broken = await call("save_camera_picture", args);
    expect([broken.isError, leaks(broken.all), broken.all.includes(PATH)]).toEqual([true, [], false]);
    await t.db.execute(sql`DROP TRIGGER cam_fail ON camera`);
    // Refused is remembered even so: it isn't asked again.
    const asked = cam.asked.length;
    expect(await call("save_camera_picture", args)).toMatchObject({
      isError: true,
      text: "The camera refused the login",
    });
    expect(cam.asked).toHaveLength(asked);
    cam.handle = locked;
    const again = { equipment_id: made.id, url: `${cam.origin}${PATH}`, login: { kind: "keep" } };
    expect((await api("POST", "/api/cameras/test", again)).statusCode).toBe(200);
  });
});

describe("a restore", () => {
  const restore = (to: TestApp, file: string) =>
    withActor(USER, () => restoreBackup(to.db, to.app.config, to.app.backupLock, file));
  let archive: Buffer;
  beforeAll(async () => {
    const out = sink();
    await writeBackup(t.db, t.app.config, out.stream);
    archive = out.bytes();
  });
  async function variant(name: string, edit: (tables: Record<string, Record<string, unknown>[]>) => void) {
    const entries = await readTarGz(archive);
    const data = JSON.parse(entries[1]!.data.toString());
    edit(data.tables);
    entries[1]!.data = Buffer.from(JSON.stringify(data));
    const file = join(work, name);
    await writeFile(file, await writeTarGz(entries.map((e) => ({ name: e.name, data: e.data }))));
    return file;
  }

  it("takes a live video address the app would take, none, and an older backup without one", async () => {
    const empty = await makeTestApp({ species: true, cameras });
    for (const live_url of ["rtsp://192.168.1.20/", "file:///etc/passwd", "http://a:b@192.168.1.20/", 5]) {
      const bad = await variant("bad-live.tar.gz", (x) => {
        x.cameras![0]!.live_url = live_url;
      });
      await expect(restore(empty, bad)).rejects.toThrow("The backup has a row this Rhizel can't take (cameras).");
    }
    await empty.close();
    for (const live_url of ["http://192.168.1.20:81/stream", null, undefined]) {
      const dst = await makeTestApp({ species: true, cameras });
      try {
        await restore(
          dst,
          await variant("live.tar.gz", (x) => {
            if (live_url === undefined) delete x.cameras![0]!.live_url;
            else x.cameras![0]!.live_url = live_url;
          }),
        );
        const [row] = await dst.db.select().from(camera).where(eq(camera.equipmentId, made.id));
        expect(row!.liveUrl).toBe(live_url ?? null);
      } finally {
        await dst.close();
      }
    }
  });

  it("brings a camera back without its login, which is typed again in the app", async () => {
    const dst = await makeTestApp({ species: true, cameras });
    const b = careApi(() => dst);
    try {
      // A tampered file can't bring a login in, nor an address the app wouldn't take.
      for (const url of ["file:///etc/passwd", "http://a:b@192.168.1.20/", 5, null]) {
        const bad = await variant("bad.tar.gz", (x) => {
          x.cameras![0]!.url = url;
        });
        await expect(restore(dst, bad)).rejects.toThrow("The backup has a row this Rhizel can't take (cameras).");
      }
      const file = await variant("full.tar.gz", (x) => {
        Object.assign(x.cameras![0]!, { username: "planted", secret: "planted", refused_at: "2026-01-01T00:00:00Z" });
      });
      await restore(dst, file);
      const [row] = await dst.db.select().from(camera).where(eq(camera.equipmentId, made.id));
      expect(row).toMatchObject({ url: `${cam.origin}${PATH}`, username: null, secret: null, refusedAt: null });
      cam.asked.length = 0;
      expect(await b.ok("GET", `/api/equipment/${made.id}/camera/live`)).toMatchObject({
        state: "login_missing",
        error: "login_missing",
        frame: null,
        retry_at: null,
      });
      expect((await b.ok("POST", `/api/equipment/${made.id}/camera/try`)).state).toBe("login_missing");
      const connect = (login: object) =>
        b.api("PUT", `/api/equipment/${made.id}/camera`, { url: `${cam.origin}${PATH}`, login });
      expect((await connect({ kind: "keep" })).json().error.issues).toEqual({ reason: "login_missing" });
      expect(cam.asked).toEqual([]);
      expect((await connect(LOGIN)).statusCode).toBe(200);
      expect((await b.ok("GET", `/api/equipment/${made.id}/camera/live`)).state).toBe("ok");
    } finally {
      await dst.close();
    }
  });

  it("of an older backup without cameras has none", async () => {
    const dst = await makeTestApp({ species: true, cameras });
    try {
      await restore(
        dst,
        await variant("older.tar.gz", (x) => {
          delete x.cameras;
          // That Rhizel had no such kind yet.
          for (const e of x.equipment!) if (e.kind === "camera") e.kind = "other";
        }),
      );
      expect(await dst.db.select().from(camera)).toEqual([]);
    } finally {
      await dst.close();
    }
  });
});

describe("0040 cameras", () => {
  const TAG = "0040_cameras";
  const statements = readFileSync(new URL(`../drizzle/${TAG}.sql`, import.meta.url), "utf8")
    .split("--> statement-breakpoint")
    .map((s) => s.trim())
    .filter(Boolean);

  it("keeps the equipment there is, takes cameras, and drops a connection with its camera", async () => {
    const latest = migrationJournal().findIndex((m) => m.tag === TAG);
    expect(latest).toBe(40);
    const rollback = new Error("rollback");
    let checked = false;
    await t.db
      .transaction(async (tx) => {
        await dropAppSchema(tx);
        await applyMigrations(tx, 0, latest - 1);
        const run = (q: ReturnType<typeof sql>) => tx.execute(q) as unknown as Promise<Record<string, any>[]>;
        const [loc] = await run(sql`INSERT INTO location (id, name) VALUES (gen_random_uuid(), 'Room') RETURNING id`);
        const device = (kind: string) =>
          run(sql`INSERT INTO equipment (id, location_id, kind, name, power)
            VALUES (gen_random_uuid(), ${loc!.id}, ${kind}, ${kind}, 'none') RETURNING id`);
        const refused = async (q: () => Promise<unknown>) => {
          try {
            await tx.transaction(async () => void (await q()));
          } catch (e) {
            const err = e as { code?: string; cause?: { code?: string } };
            return err.cause?.code ?? err.code;
          }
          return undefined;
        };
        await device("light");
        await tx.execute(sql`SAVEPOINT before`);
        expect(await refused(() => device("camera"))).toBe("23514");
        await tx.execute(sql`ROLLBACK TO SAVEPOINT before`);

        for (const s of statements) await tx.execute(sql.raw(s));

        const [eq] = await device("camera");
        expect(await run(sql`SELECT kind FROM equipment ORDER BY kind`)).toEqual([
          { kind: "camera" },
          { kind: "light" },
        ]);
        await run(sql`INSERT INTO camera (equipment_id, url, login_kind, secret)
          VALUES (${eq!.id}, 'http://192.168.1.20/', 'token', 'x')`);
        await run(sql`DELETE FROM equipment WHERE id = ${eq!.id}`);
        expect(await run(sql`SELECT * FROM camera`)).toEqual([]);
        checked = true;
        throw rollback;
      })
      .catch((e: unknown) => {
        if (e !== rollback) throw e;
      });
    expect(checked).toBe(true);
  });
});
