import type { CameraDetail, CameraLive, EquipmentView, Photo } from "@rhizel/shared";
import { eq } from "drizzle-orm";
import sharp from "sharp";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Cameras } from "../src/cameras/service.js";
import { camera } from "../src/db/schema.js";
import { type FakeCamera, fakeCamera, picture, testNet } from "./cameraHelpers.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";

let t: TestApp;
let cam: FakeCamera;
const { api, ok, room, tote, plant, vessel } = careApi(() => t);
const FRESH = 250;
const RETRY = 1000;
beforeAll(async () => {
  cam = await fakeCamera();
  t = await makeTestApp({
    species: true,
    cameras: {
      net: testNet({ "cam.example": ["127.0.0.1"] }),
      limits: { totalMs: 2000 },
      timing: { freshMs: FRESH, retryMs: RETRY, patienceMs: 100 },
    },
  });
});
afterAll(async () => {
  await t?.close();
  await cam?.close();
});
beforeEach(() => {
  cam.asked.length = 0;
  cam.handle = cam.jpeg;
});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const LOGIN = { kind: "password", username: "viewer", password: "hunter2-secret" };
const NONE = { kind: "none" };
const basic = `Basic ${Buffer.from("viewer:hunter2-secret").toString("base64")}`;
/** Wants Basic with the right password. */
const locked: FakeCamera["handle"] = (req, res) =>
  req.headers.authorization === basic
    ? cam.jpeg(req, res)
    : res.writeHead(401, { "www-authenticate": 'Basic realm="cam"' }).end();
const down: FakeCamera["handle"] = (req) => req.socket.destroy();
const url = (path = "/snap.jpg") => `${cam.origin}${path}`;

const add = async (extra: object = {}, login: object = NONE): Promise<EquipmentView> => {
  const made = await ok(
    "POST",
    "/api/cameras",
    {
      location_id: await room(),
      name: "Shelf camera",
      power: "none",
      connection: { url: url(), login, save_pictures: true },
      ...extra,
    },
    201,
  );
  cam.asked.length = 0;
  return made;
};
const live = (id: string): Promise<CameraLive> => ok("GET", `/api/equipment/${id}/camera/live`);
const tryNow = (id: string): Promise<CameraLive> => ok("POST", `/api/equipment/${id}/camera/try`);
const detail = (id: string): Promise<CameraDetail> => ok("GET", `/api/equipment/${id}/camera`);
const failed = async (method: "POST" | "PUT", path: string, body: object, reason: string) => {
  const res = await api(method, path, body);
  expect([res.statusCode, res.json().error.code, res.json().error.issues]).toEqual([422, "camera_failed", { reason }]);
};

describe("trying an address", () => {
  it("answers the picture itself, kept by nobody", async () => {
    const res = await api("POST", "/api/cameras/test", { url: url(), login: NONE });
    expect(res.statusCode).toBe(200);
    expect(res.headers).toMatchObject({ "content-type": "image/jpeg", "cache-control": "private, no-store" });
    expect((await sharp(res.rawPayload).metadata()).format).toBe("jpeg");
  });

  it("says why there is none", async () => {
    const test = (reason: string, login: object = NONE, u = url()) =>
      failed("POST", "/api/cameras/test", { url: u, login }, reason);
    cam.handle = (_req, res) => res.writeHead(200, { "content-type": "text/html" }).end("<p>");
    await test("not_a_picture");
    cam.handle = down;
    await test("unreachable");
    cam.handle = locked;
    await test("login_refused", { ...LOGIN, password: "wrong" });
    await test("login_needed");
    cam.handle = (_req, res) => void res.writeHead(200, { "content-type": "multipart/x-mixed-replace" }).write("-");
    await test("video_stream");
    cam.handle = (_req, res) => res.writeHead(200, { "content-type": "image/jpeg" }).end("not an image");
    await test("bad_image");
    cam.handle = (_req, res) => res.writeHead(302, { location: "http://169.254.169.254/" }).end();
    await test("redirected");
    for (const host of ["169.254.169.254", "8.8.8.8", "[::1]", "[::ffff:169.254.169.254]"])
      await test("address_refused", NONE, `http://${host}/`);
  });

  it("refuses an address with a login in it, another scheme, and never repeats what was typed", async () => {
    for (const body of [
      { url: "http://viewer:hunter2-secret@192.168.1.20/", login: NONE },
      { url: "rtsp://192.168.1.20/hunter2-secret", login: NONE },
      { url: url(), login: { ...LOGIN, password: "hunter2-secret\n" } },
      { url: url(), login: { kind: "token", token: "hunter2-secret with spaces" } },
      { url: url(), login: { kind: "hunter2-secret" } },
      { url: url(), login: { kind: "keep" } },
    ]) {
      const res = await api("POST", "/api/cameras/test", body);
      expect([res.statusCode, res.body.includes("hunter2-secret")]).toEqual([400, false]);
    }
    expect(cam.asked).toEqual([]);
  });

  it("every camera route needs the app's login", async () => {
    const { id } = await add();
    const frame = (await live(id)).frame!;
    const connection = { url: url(), login: NONE };
    for (const [method, path, payload] of [
      ["POST", "/api/cameras/test", connection],
      ["POST", "/api/cameras/test-live", { ...connection, live_url: url("/stream") }],
      ["GET", `/api/equipment/${id}/camera/stream`],
      ["POST", "/api/cameras", { location_id: await room(), name: "Cam", power: "none", connection }],
      ["GET", `/api/equipment/${id}/camera`],
      ["PUT", `/api/equipment/${id}/camera`, connection],
      ["GET", `/api/equipment/${id}/camera/live`],
      ["POST", `/api/equipment/${id}/camera/try`],
      ["GET", frame.url],
      ["POST", `/api/equipment/${id}/camera/save`, { frame: frame.id, target: { type: "plant", id } }],
      ["PATCH", `/api/equipment/${id}/camera`, { timelapse: true }],
      ["GET", "/api/cameras/timelapses"],
      ["GET", `/api/equipment/${id}/camera/timelapse`],
      ["GET", `/api/equipment/${id}/camera/timelapse/pictures`],
      ["GET", `/api/equipment/${id}/camera/timelapse/pictures/${id}`],
      ["POST", `/api/equipment/${id}/camera/timelapse/pictures/${id}/save`, { target: { type: "plant", id } }],
    ] as const)
      expect([path, (await t.app.inject({ method, url: path, payload })).statusCode]).toEqual([path, 401]);
  });
});

describe("adding and changing", () => {
  it("saves a camera only when it gave a picture, asked once", async () => {
    const location_id = await room();
    const body = { location_id, name: "Cam", power: "none", connection: { url: url(), login: LOGIN } };
    cam.handle = down;
    await failed("POST", "/api/cameras", body, "unreachable");
    expect(await ok("GET", `/api/equipment?location_id=${location_id}`)).toEqual([]);

    cam.handle = locked;
    cam.asked.length = 0;
    const made: EquipmentView = await ok("POST", "/api/cameras", body, 201);
    expect(made).toMatchObject({ kind: "camera", camera: { state: "ok", error: null } });
    // Without the login, then with it.
    expect(cam.asked).toHaveLength(2);
    // The picture that proved it is the first one shown.
    const first = await live(made.id);
    expect(first.frame!.at).toBe(made.camera!.last_picture_at);
    expect(cam.asked).toHaveLength(2);
    expect(await detail(made.id)).toMatchObject({ url: url(), login_kind: "password", state: "ok", sees: [] });
  });

  it("keeps the saved login on the same host, and wants it typed again for another", async () => {
    cam.handle = locked;
    const { id } = await add({}, LOGIN);
    const keep = { kind: "keep" };
    const path = `/api/equipment/${id}/camera`;
    expect(
      (await api("POST", "/api/cameras/test", { equipment_id: id, url: url("/big.jpg"), login: keep })).statusCode,
    ).toBe(200);
    await ok("PUT", path, { url: url("/big.jpg"), login: keep });
    expect(await detail(id)).toMatchObject({ url: url("/big.jpg"), login_kind: "password" });

    cam.asked.length = 0;
    const other = `http://cam.example:${cam.port}/snap.jpg`;
    await failed("PUT", path, { url: other, login: keep }, "login_missing");
    await failed("POST", "/api/cameras/test", { equipment_id: id, url: other, login: keep }, "login_missing");
    await failed("PUT", path, { url: `https://127.0.0.1:${cam.port}/`, login: keep }, "login_missing");
    expect(cam.asked).toEqual([]);
    expect(await detail(id)).toMatchObject({ url: url("/big.jpg") });
    await ok("PUT", path, { url: other, login: LOGIN });
    expect(await detail(id)).toMatchObject({ url: other });
  });

  it("a change that gives no picture changes nothing", async () => {
    const { id } = await add();
    cam.handle = down;
    await failed("PUT", `/api/equipment/${id}/camera`, { url: url("/new"), login: NONE }, "unreachable");
    expect(await detail(id)).toMatchObject({ url: url(), state: "ok" });
  });

  it("its name, place and scope change without asking it", async () => {
    const { id, location_id } = await add();
    cam.handle = down;
    const v = await vessel(location_id);
    const edited = await ok("PATCH", `/api/equipment/${id}`, {
      name: "Tray camera",
      serves: [{ type: "vessel", id: v.id }],
    });
    expect(edited).toMatchObject({ name: "Tray camera", serves: [{ type: "vessel", id: v.id }] });
    await ok("PATCH", `/api/equipment/${id}`, { location_id: await room() });
    expect(cam.asked).toEqual([]);
  });

  it("isn't connected through the equipment routes, and stays a camera", async () => {
    const { id, location_id } = await add();
    await ok("PATCH", `/api/equipment/${id}`, { connection: { url: "http://192.168.1.9/", login: NONE } });
    expect(await detail(id)).toMatchObject({ url: url() });
    expect((await api("PATCH", `/api/equipment/${id}`, { kind: "light" })).statusCode).toBe(400);

    // A camera added without an address has none until it is given one.
    const bare = await ok("POST", "/api/equipment", { location_id, kind: "camera", name: "Bare" }, 201);
    expect(bare.camera).toBeNull();
    expect((await api("GET", `/api/equipment/${bare.id}/camera/live`)).statusCode).toBe(404);
    const joined = await ok("PUT", `/api/equipment/${bare.id}/camera`, { url: url(), login: NONE });
    expect(joined.camera.state).toBe("ok");

    const fan = await ok("POST", "/api/equipment", { location_id, kind: "fan", name: "Fan", watts: 5 }, 201);
    expect(fan.camera).toBeNull();
    expect((await api("PUT", `/api/equipment/${fan.id}/camera`, { url: url(), login: NONE })).statusCode).toBe(400);
  });
});

describe("looking", () => {
  it("asks only while someone looks, and one picture serves everyone", async () => {
    const { id } = await add();
    await sleep(FRESH + 20);
    // Lists and pages that show its state don't ask it.
    await ok("GET", "/api/equipment");
    await detail(id);
    expect(cam.asked).toEqual([]);

    cam.handle = (req, res) => void setTimeout(() => cam.jpeg(req, res), 40);
    const views = await Promise.all(Array.from({ length: 8 }, () => live(id)));
    expect(cam.asked).toHaveLength(1);
    expect(new Set(views.map((v) => v.frame!.id)).size).toBe(1);
    // Still fresh.
    await live(id);
    expect(cam.asked).toHaveLength(1);
    await sleep(FRESH + 20);
    const next = await live(id);
    expect(cam.asked).toHaveLength(2);
    expect(next.frame!.id).not.toBe(views[0]!.frame!.id);
    const pic = await api("GET", next.frame!.url);
    expect(pic.headers).toMatchObject({ "content-type": "image/jpeg", "cache-control": "private, no-store" });
    expect((await api("GET", `/api/equipment/${id}/camera/frames/nope`)).statusCode).toBe(410);
  });

  it("a slow camera doesn't hold up a viewer who has a picture", async () => {
    const { id } = await add();
    const before = await live(id);
    await sleep(FRESH + 20);
    cam.handle = (req, res) => void setTimeout(() => cam.jpeg(req, res), 300);
    expect((await live(id)).frame!.id).toBe(before.frame!.id);
    await sleep(260);
    expect((await live(id)).frame!.id).not.toBe(before.frame!.id);
  });

  it("never asks more than four cameras at once", async () => {
    const ids = await Promise.all(Array.from({ length: 6 }, async () => (await add()).id));
    await sleep(FRESH + 20);
    let [now, most] = [0, 0];
    cam.handle = (req, res) => {
      most = Math.max(most, ++now);
      setTimeout(() => {
        now--;
        cam.jpeg(req, res);
      }, 50);
    };
    await Promise.all(ids.map(tryNow));
    expect(most).toBe(4);
  });

  it("keeps the last picture when it stops answering, and asks again after a while or on Try now", async () => {
    const { id } = await add();
    const good = (await live(id)).frame!;
    await sleep(FRESH + 20);
    cam.handle = down;
    const out = await live(id);
    expect(out).toMatchObject({ state: "unreachable", error: "unreachable", frame: good });
    expect(out.message).toBe("Nothing answered at that address");
    expect(Date.parse(out.retry_at!)).toBeGreaterThan(Date.now());
    expect((await api("GET", good.url)).statusCode).toBe(200);
    await sleep(FRESH + 20);
    await live(id);
    await live(id);
    expect(cam.asked).toHaveLength(1);
    await tryNow(id);
    expect(cam.asked).toHaveLength(2);
    // Counted from the last try.
    await sleep(RETRY + 20);
    cam.handle = cam.jpeg;
    expect(await live(id)).toMatchObject({ state: "ok", error: null, message: null, retry_at: null });
    expect(cam.asked).toHaveLength(3);
  });

  it("an address that turned into a web page says so", async () => {
    const { id } = await add();
    await sleep(FRESH + 20);
    cam.handle = (_req, res) => res.writeHead(200, { "content-type": "text/html" }).end("<p>");
    expect(await live(id)).toMatchObject({ state: "not_a_picture", error: "not_a_picture" });
    expect((await ok("GET", `/api/equipment/${id}`)).camera.state).toBe("not_a_picture");
  });

  it("a refused login is never tried again by itself, not even by Try now or after a restart", async () => {
    cam.handle = locked;
    const { id } = await add({}, LOGIN);
    await sleep(FRESH + 20);
    cam.handle = (_req, res) => res.writeHead(401, { "www-authenticate": 'Basic realm="cam"' }).end();
    expect(await live(id)).toMatchObject({ state: "login_refused", error: "login_refused", retry_at: null });
    const asked = cam.asked.length;
    await sleep(RETRY + 20);
    await live(id);
    expect(await tryNow(id)).toMatchObject({ state: "login_refused", retry_at: null });
    // A new process knows only what is in the database.
    const restarted = new Cameras(t.db, t.photoDir, { net: testNet(), timing: { freshMs: 0, retryMs: 0 } });
    expect(await restarted.look(id)).toMatchObject({ state: "login_refused", frame: null });
    expect(cam.asked).toHaveLength(asked);

    // A test of the saved login that is refused again changes nothing; one that works ends it.
    const again = { equipment_id: id, url: url(), login: { kind: "keep" } };
    await failed("POST", "/api/cameras/test", again, "login_refused");
    expect((await live(id)).state).toBe("login_refused");
    cam.handle = locked;
    expect((await api("POST", "/api/cameras/test", again)).statusCode).toBe(200);
    expect((await live(id)).state).toBe("ok");
    expect((await t.db.select().from(camera).where(eq(camera.equipmentId, id)))[0]!.refusedAt).toBeNull();
  });

  it("a camera that says no before any login was sent is asked again after a while", async () => {
    for (const login of [NONE, LOGIN]) {
      cam.handle = cam.jpeg;
      const { id } = await add({}, login);
      await sleep(FRESH + 20);
      cam.handle = (_req, res) => res.writeHead(403).end();
      const out = await live(id);
      expect([out.state, out.retry_at]).toEqual(["not_a_picture", expect.any(String)]);
      expect((await t.db.select().from(camera).where(eq(camera.equipmentId, id)))[0]!.refusedAt).toBeNull();
      cam.handle = cam.jpeg;
      expect((await tryNow(id)).state).toBe("ok");
    }
  });

  it("four that never finish their answer don't stop the others", async () => {
    const { id } = await add();
    const stuck = await Promise.all(Array.from({ length: 4 }, async () => (await add()).id));
    await sleep(FRESH + 20);
    cam.handle = (req) =>
      void req.socket.write("HTTP/1.1 101 Switching Protocols\r\nupgrade: x\r\nconnection: upgrade\r\n\r\n");
    for (const out of await Promise.all(stuck.map(tryNow))) expect(out.state).toBe("unreachable");
    cam.handle = cam.jpeg;
    expect((await tryNow(id)).state).toBe("ok");
  });

  it("a new login ends a refused one", async () => {
    cam.handle = locked;
    const { id } = await add({}, LOGIN);
    await sleep(FRESH + 20);
    const changed = `Basic ${Buffer.from("viewer:new-one").toString("base64")}`;
    cam.handle = (req, res) =>
      req.headers.authorization === changed
        ? cam.jpeg(req, res)
        : res.writeHead(401, { "www-authenticate": 'Basic realm="cam"' }).end();
    expect((await live(id)).state).toBe("login_refused");
    await ok("PUT", `/api/equipment/${id}/camera`, { url: url(), login: { ...LOGIN, password: "new-one" } });
    expect((await live(id)).state).toBe("ok");
  });

  it("one that is out of use isn't asked, and a deleted one is gone with its connection", async () => {
    const { id } = await add();
    const { frame } = await live(id);
    await ok("POST", `/api/equipment/${id}/retire`);
    cam.asked.length = 0;
    for (const [method, path] of [
      ["GET", `/api/equipment/${id}/camera/live`],
      ["POST", `/api/equipment/${id}/camera/try`],
      ["GET", frame!.url],
    ] as const)
      expect([path, (await api(method, path)).statusCode]).toEqual([path, 409]);
    expect(cam.asked).toEqual([]);
    await ok("POST", `/api/equipment/${id}/restore`);
    expect((await live(id)).state).toBe("ok");
    const res = await api("DELETE", `/api/equipment/${id}`);
    expect(res.statusCode).toBeLessThan(300);
    expect((await api("GET", `/api/equipment/${id}/camera/live`)).statusCode).toBe(404);
    expect(await t.db.select().from(camera).where(eq(camera.equipmentId, id))).toEqual([]);
  });
});

describe("saving a picture", () => {
  const save = (id: string, frame: string, target: object, extra: object = {}) =>
    api("POST", `/api/equipment/${id}/camera/save`, { frame, target, ...extra });

  it("stores the picture on the screen on anything it looks at, once", async () => {
    const r = await room();
    const sys = await tote(r);
    const p = await plant({ type: "site", id: sys.sites[0]!.id });
    const v = await vessel(r);
    const packet = await ok(
      "POST",
      "/api/packets",
      { species_id: "capsicum-annuum", count_kind: "exact", count: 10 },
      201,
    );
    const batch = await ok("POST", "/api/seed-batches", { vessel_id: v.id, packet_id: packet.id, sown_count: 5 }, 201);
    const { id } = await add({
      location_id: r,
      serves: [
        { type: "system", id: sys.id },
        { type: "vessel", id: v.id },
      ],
    });
    const { sees } = await detail(id);
    expect(sees.map((s) => [s.type, s.id])).toEqual([
      ["system", sys.id],
      ["vessel", v.id],
      ["batch", batch.id],
      ["plant", p.id],
    ]);

    const frame = (await live(id)).frame!;
    // A newer picture comes, and the camera goes: the one on the screen is what is saved.
    await sleep(FRESH + 20);
    expect((await live(id)).frame!.id).not.toBe(frame.id);
    cam.handle = down;
    cam.asked.length = 0;
    for (const { type, id: target } of sees) {
      const res = await save(id, frame.id, { type, id: target }, { caption: "First leaves" });
      expect(res.statusCode, res.body).toBe(201);
      expect(res.json()).toMatchObject({
        owner_type: type,
        owner_id: target,
        caption: "First leaves",
        taken_at: frame.at,
      });
    }
    expect(cam.asked).toEqual([]);

    const { entries } = await ok("GET", "/api/activity?limit=4");
    expect(entries.map((a: { action: string }) => a.action)).toEqual(Array(4).fill("photo.add"));
    const photos: Photo[] = await ok("GET", `/api/photos?owner_type=plant&owner_id=${p.id}`);
    expect(photos).toHaveLength(1);
    expect((await api("DELETE", `/api/photos/${photos[0]!.id}`)).statusCode).toBeLessThan(300);
  });

  it("refuses what it doesn't look at, a picture let go, and one of another camera", async () => {
    const r = await room();
    const [seen, unseen] = [await vessel(r), await vessel(r)];
    const serves = [{ type: "vessel", id: seen.id }];
    const { id } = await add({ location_id: r, serves });
    const other = await add({ location_id: r, serves });
    const frame = (await live(id)).frame!.id;
    expect((await save(id, frame, { type: "vessel", id: unseen.id })).statusCode).toBe(400);
    const gone = await save(other.id, frame, { type: "vessel", id: seen.id });
    expect([gone.statusCode, gone.json().error.code]).toEqual([410, "picture_gone"]);
    expect((await save(id, "nope", { type: "vessel", id: seen.id })).statusCode).toBe(410);
    expect((await save(id, frame, { type: "equipment", id })).statusCode).toBe(400);
    expect(await ok("GET", `/api/photos?owner_type=vessel&owner_id=${seen.id}`)).toEqual([]);
  });

  it("the same save sent twice makes one photo", async () => {
    const r = await room();
    const v = await vessel(r);
    const { id } = await add({ location_id: r, whole_room: true });
    const frame = (await live(id)).frame!.id;
    const send = () =>
      t.app.inject({
        method: "POST",
        url: `/api/equipment/${id}/camera/save`,
        headers: { cookie: t.cookie, "idempotency-key": "0b7f8c1e-52a4-4d5e-9a53-6a0c1f7b2d11" },
        payload: { frame, target: { type: "vessel", id: v.id } },
      });
    const first = await send();
    expect(first.statusCode, first.body).toBe(201);
    t.app.cameras.forget(id);
    const second = await send();
    expect([second.statusCode, second.json().id]).toEqual([201, first.json().id]);
    expect(await ok("GET", `/api/photos?owner_type=vessel&owner_id=${v.id}`)).toHaveLength(1);
  });
});

describe("among the other equipment", () => {
  it("affects nothing, but is found by what it looks at", async () => {
    const r = await room();
    const v = await vessel(r);
    const { id } = await add({ location_id: r, whole_room: true });
    expect(await ok("GET", `/api/affects?type=vessel&id=${v.id}`)).toEqual([]);
    const found: EquipmentView[] = await ok("GET", `/api/equipment?target_type=vessel&target_id=${v.id}`);
    expect(found.map((e) => e.id)).toEqual([id]);
    expect((await ok("GET", `/api/vessels/${v.id}`)).heated ?? null).toBeFalsy();
  });

  it("its watts count in Costs", async () => {
    const { id } = await add({ power: "fixed", watts: 6, hours_per_day: 24, in_use_since: "2026-01-01" });
    const { electricity } = await ok("GET", "/api/costs/summary?range=all");
    expect(electricity.find((e: { equipment_id: string }) => e.equipment_id === id)).toMatchObject({ watts: 6 });
  });
});

describe("a camera that serves a file it renews now and then", () => {
  /** The newest file: `color` says which picture, saved at `savedAt`. */
  const serve = async (color: string, savedAt: number) => {
    const jpeg = await picture(color);
    cam.handle = (_req, res) =>
      res.writeHead(200, { "content-type": "image/jpeg", "last-modified": new Date(savedAt).toUTCString() }).end(jpeg);
  };
  const ago = (iso: string) => Math.round((Date.now() - Date.parse(iso)) / 10_000) * 10;

  it("dates the picture when it was saved, not when it was asked for", async () => {
    const { id } = await add();
    await serve("#a33", Date.now() - 600_000);
    await sleep(FRESH + 20);
    await live(id);
    await sleep(FRESH + 20);
    const old = await live(id);
    expect([old.state, old.frame?.current, ago(old.frame!.at)]).toEqual(["ok", false, 600]);
    // The same file again is the same picture.
    await sleep(FRESH + 20);
    expect((await live(id)).frame).toEqual(old.frame);
    expect(cam.asked.length).toBeGreaterThan(1);

    await serve("#33a", Date.now());
    await sleep(FRESH + 20);
    await live(id);
    const renewed = await live(id);
    expect(renewed.frame?.current).toBe(true);
    expect(renewed.frame?.id).not.toBe(old.frame?.id);
  });

  it("doesn't believe a time that stays the same while the picture changes", async () => {
    const { id } = await add();
    const never = Date.now() - 30 * 86_400_000;
    for (const color of ["#a33", "#33a"]) {
      await serve(color, never);
      await sleep(FRESH + 20);
      await live(id);
      await sleep(50);
    }
    expect((await live(id)).frame?.current).toBe(true);
  });
});
