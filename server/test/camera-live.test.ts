import type { ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { CameraDetail, EquipmentView } from "@rhizel/shared";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { LiveVideo, MAX_VIEWERS, Viewer } from "../src/cameras/video.js";
import { type FakeCamera, fakeCamera, picture, testNet } from "./cameraHelpers.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, TEST_PASSWORD, type TestApp } from "./helpers.js";

const STALL = 400;
const LOGIN = { kind: "password", username: "viewer", password: "hunter2-secret" };
const NONE = { kind: "none" };
const basic = `Basic ${Buffer.from("viewer:hunter2-secret").toString("base64")}`;

let t: TestApp;
/** Gives pictures; `board` gives video on another port, as small boards do. */
let cam: FakeCamera;
let board: FakeCamera;
let frame: Buffer;
/** The board's open videos. */
const playing = new Set<ServerResponse>();
const { api, ok, room } = careApi(() => t);

const part = (jpeg: Buffer) =>
  Buffer.concat([Buffer.from(`--f\r\nContent-Length: ${jpeg.length}\r\n\r\n`), jpeg, Buffer.from("\r\n")]);
/** A video that sends a picture every 20 ms. */
const video: FakeCamera["handle"] = (_req, res) => {
  res.writeHead(200, { "content-type": "multipart/x-mixed-replace; boundary=f" });
  const send = () => res.write(part(frame));
  send();
  const timer = setInterval(send, 20);
  playing.add(res);
  res.on("close", () => {
    clearInterval(timer);
    playing.delete(res);
  });
};
const locked =
  (then: FakeCamera["handle"]): FakeCamera["handle"] =>
  (req, res) =>
    req.headers.authorization === basic
      ? then(req, res)
      : res.writeHead(401, { "www-authenticate": 'Basic realm="cam"' }).end();

async function makeApp() {
  const app = await makeTestApp({
    cameras: {
      net: testNet({ "cam.example": ["127.0.0.1"], "other.example": ["127.0.0.1"] }),
      limits: { totalMs: 2000 },
      video: { stallMs: STALL },
      timing: { freshMs: 0 },
    },
  });
  await app.app.listen({ port: 0, host: "127.0.0.1" });
  return app;
}

beforeAll(async () => {
  [cam, board, frame] = await Promise.all([fakeCamera(), fakeCamera(), picture("#c22")]);
  t = await makeApp();
});
afterAll(async () => {
  await t?.close();
  await cam?.close();
  await board?.close();
});
beforeEach(() => {
  cam.handle = cam.jpeg;
  board.handle = video;
  cam.asked.length = 0;
  board.asked.length = 0;
});
const open = new Set<AbortController>();
afterEach(async () => {
  for (const c of open) c.abort();
  open.clear();
  await vi.waitFor(() => expect(playing.size).toBe(0));
});

const live = (path = "/stream") => `${board.origin}${path}`;
const connection = (over: object = {}) => ({ url: `${cam.origin}/snap.jpg`, login: NONE, live_url: live(), ...over });
const add = async (over: object = {}): Promise<EquipmentView> => {
  const body = { location_id: await room(), name: "Cam", power: "none", connection: connection(over) };
  const made = await ok("POST", "/api/cameras", body, 201);
  await vi.waitFor(() => expect(playing.size).toBe(0));
  cam.asked.length = 0;
  board.asked.length = 0;
  return made;
};
const detail = (id: string): Promise<CameraDetail> => ok("GET", `/api/equipment/${id}/camera`);
const reasonOf = (res: { json: () => { error: { issues: unknown } } }) => res.json().error.issues;

const baseOf = (from: TestApp) => `http://127.0.0.1:${(from.app.server.address() as AddressInfo).port}`;

/** A screen that watches: what it was answered, and its bytes until it ends. */
async function watch(id: string, headers: Record<string, string> = {}, from = t) {
  const ctl = new AbortController();
  open.add(ctl);
  const res = await fetch(`${baseOf(from)}/api/equipment/${id}/camera/stream`, {
    headers: { cookie: from.cookie, ...headers },
    signal: ctl.signal,
  });
  const reader = res.body!.getReader();
  return {
    res,
    leave: () => ctl.abort(),
    read: async () => Buffer.from((await reader.read()).value ?? []),
    /** Settles when the server ends it. */
    ended: async () => {
      while (!(await reader.read()).done);
      return true;
    },
  };
}

describe("watching live", () => {
  it("opens one camera connection for everyone and closes it with the last", async () => {
    const { id } = await add();
    const a = await watch(id);
    expect([a.res.status, a.res.headers.get("content-type")]).toEqual([
      200,
      "multipart/x-mixed-replace; boundary=rhizel-frame",
    ]);
    expect(a.res.headers.get("cache-control")).toBe("private, no-store, no-transform");
    expect(a.res.headers.get("x-accel-buffering")).toBe("no");
    const b = await watch(id, { accept: "multipart/mixed" });
    expect(b.res.headers.get("content-type")).toBe("multipart/mixed; boundary=rhizel-frame");
    let got = Buffer.alloc(0);
    while (!got.includes(frame)) got = Buffer.concat([got, await b.read()]);
    expect(board.asked).toHaveLength(1);

    a.leave();
    await new Promise((r) => setTimeout(r, 60));
    expect(playing.size).toBe(1);
    b.leave();
    await vi.waitFor(() => expect(playing.size).toBe(0));
    await watch(id);
    expect(board.asked).toHaveLength(2);
  });

  it("stops asking a camera nobody waits for any more", async () => {
    const { id } = await add();
    let asked: ServerResponse | null = null;
    let closed = false;
    board.handle = (_req, res) => {
      asked = res;
      res.on("close", () => {
        closed = true;
      });
    };
    const ctl = new AbortController();
    const waiting = fetch(`${baseOf(t)}/api/equipment/${id}/camera/stream`, {
      headers: { cookie: t.cookie },
      signal: ctl.signal,
    }).catch(() => "left");
    await vi.waitFor(() => expect(asked).not.toBeNull());
    ctl.abort();
    expect(await waiting).toBe("left");
    await vi.waitFor(() => expect(closed).toBe(true), { timeout: STALL / 2 });
  });

  it.each([
    [
      "a web page",
      (res: ServerResponse) => res.writeHead(200, { "content-type": "text/html" }).end("hi"),
      "not_a_video",
    ],
    [
      "one picture",
      (res: ServerResponse) => res.writeHead(200, { "content-type": "image/jpeg" }).end(frame),
      "not_a_video",
    ],
    ["another address", (res: ServerResponse) => res.writeHead(302, { location: "/x" }).end(), "redirected"],
    ["an error", (res: ServerResponse) => res.writeHead(503).end(), "error_answer"],
    ["nothing", () => undefined, "unreachable"],
    [
      "a video without pictures",
      (res: ServerResponse) =>
        res.writeHead(200, { "content-type": "multipart/x-mixed-replace; boundary=f" }).write("--f\r\n"),
      "no_frames",
    ],
  ])("says why when the camera gives %s", async (_, answer, reason) => {
    const { id } = await add();
    board.handle = (_req, res) => void answer(res);
    const { res } = await watch(id);
    expect(res.status).toBe(422);
    // The camera itself is as well as its pictures.
    expect((await detail(id)).state).toBe("ok");
    board.handle = video;
    const failed = await api("GET", `/api/equipment/${id}/camera/live`);
    expect(failed.json().state).toBe("ok");
    board.handle = (_req, r) => void answer(r);
    expect(reasonOf(await api("GET", `/api/equipment/${id}/camera/stream`))).toEqual({ reason });
  });

  it("ends when no picture comes for a while, and when the camera ends it", async () => {
    const { id } = await add();
    board.handle = (_req, res) => {
      res.writeHead(200, { "content-type": "multipart/x-mixed-replace; boundary=f" });
      res.write(Buffer.concat([part(frame), Buffer.from("--f\r\n")]));
    };
    const from = Date.now();
    expect(await (await watch(id)).ended()).toBe(true);
    expect(Date.now() - from).toBeGreaterThan(STALL / 2);
    board.handle = (_req, res) => {
      res.writeHead(200, { "content-type": "multipart/x-mixed-replace; boundary=f" });
      res.end(Buffer.concat([part(frame), Buffer.from("--f--\r\n")]));
    };
    expect(await (await watch(id)).ended()).toBe(true);
  });

  it("goes on giving pictures while it plays", async () => {
    const { id } = await add();
    await watch(id);
    expect((await ok("POST", `/api/equipment/${id}/camera/try`)).frame.current).toBe(true);
    expect(cam.asked).toHaveLength(1);
    expect(playing.size).toBe(1);
  });

  it("has a limit of screens", async () => {
    const { id } = await add();
    const screens = await Promise.all(Array.from({ length: MAX_VIEWERS }, () => watch(id)));
    expect((await watch(id)).res.status).toBe(503);
    screens[0]!.leave();
    await vi.waitFor(async () => expect((await watch(id)).res.status).toBe(200));
    expect(board.asked).toHaveLength(1);
  });

  it("isn't there without a login, an address or a camera in use, nor as HEAD", async () => {
    const { id } = await add({ live_url: null });
    const path = `/api/equipment/${id}/camera/stream`;
    expect((await t.app.inject({ url: path })).statusCode).toBe(401);
    expect((await api("GET", path)).statusCode).toBe(404);
    expect((await t.app.inject({ method: "HEAD", url: path, headers: { cookie: t.cookie } })).statusCode).toBe(404);
    const other = (await add()).id;
    await ok("POST", `/api/equipment/${other}/retire`, {});
    expect((await api("GET", `/api/equipment/${other}/camera/stream`)).statusCode).toBe(409);
    expect(board.asked).toEqual([]);
  });
});

describe("a change while someone watches", () => {
  it("ends it when the camera is retired or deleted", async () => {
    for (const [method, path] of [
      ["POST", "/retire"],
      ["DELETE", ""],
    ] as const) {
      const { id } = await add();
      const a = await watch(id);
      const res = await api(method, `/api/equipment/${id}${path}`, method === "POST" ? {} : undefined);
      expect(res.statusCode).toBeLessThan(300);
      expect(await a.ended()).toBe(true);
      await vi.waitFor(() => expect(playing.size).toBe(0));
    }
  });

  it("ends it when the live address goes, not when only a picture setting changes", async () => {
    const { id } = await add();
    const a = await watch(id);
    await ok("PUT", `/api/equipment/${id}/camera`, { url: `${cam.origin}/other.jpg`, login: { kind: "keep" } });
    await ok("PATCH", `/api/equipment/${id}/camera`, { save_pictures: true });
    expect(playing.size).toBe(1);
    // Neither a kept address nor clearing one asks the board.
    expect(board.asked).toHaveLength(1);
    await ok("PUT", `/api/equipment/${id}/camera`, connection({ live_url: null }));
    expect(await a.ended()).toBe(true);
    expect((await detail(id)).live_url).toBeNull();
    expect(board.asked).toHaveLength(1);
  });

  it("ends it when a new password logs the screen out", async () => {
    const { id } = await add();
    const a = await watch(id);
    const changed = await api("POST", "/api/auth/password", {
      current: TEST_PASSWORD,
      password: "another-long-password",
    });
    expect(changed.statusCode, changed.body).toBeLessThan(300);
    expect(await a.ended()).toBe(true);
    t.cookie = String(changed.headers["set-cookie"]).split(";")[0]!;
    await watch(id);
  });
});

describe("a slow screen", () => {
  /** A response that takes one write and then nothing until `drain`. */
  const slow = () => {
    const listeners: (() => void)[] = [];
    const res = {
      written: [] as Buffer[],
      full: true,
      destroyed: false,
      on: (_: string, f: () => void) => listeners.push(f),
      writeHead: () => undefined,
      write(b: Buffer | string) {
        if (typeof b === "string") return true;
        res.written.push(b);
        return !res.full;
      },
      end: () => undefined,
      destroy: () => {
        res.destroyed = true;
      },
      drain: () => {
        for (const f of listeners) f();
      },
    };
    return res;
  };

  it("skips to the newest picture and holds one at most", () => {
    const res = slow();
    const viewer = new Viewer(res as unknown as ServerResponse);
    viewer.show(Buffer.from("1"));
    viewer.start(false);
    for (const n of ["2", "3", "4"]) viewer.show(Buffer.from(n));
    expect(res.written.map(String)).toEqual(["1"]);
    res.drain();
    expect(res.written.map(String)).toEqual(["1", "4"]);
    viewer.end();
    res.drain();
    viewer.show(Buffer.from("5"));
    expect([res.written.length, res.destroyed]).toEqual([2, true]);
  });

  it("is let go when it takes nothing for long", async () => {
    const res = slow();
    const viewer = new Viewer(res as unknown as ServerResponse, 30);
    viewer.start(false);
    viewer.show(Buffer.from("1"));
    await vi.waitFor(() => expect([viewer.ended, res.destroyed]).toEqual([true, true]));
  });

  it("doesn't slow the others", async () => {
    // Big pictures fill the slow screen's connection at once.
    const small = frame;
    frame = Buffer.concat([small.subarray(0, -2), Buffer.alloc(1_000_000, 1), small.subarray(-2)]);
    try {
      const { id } = await add();
      await watch(id);
      const fast = await watch(id);
      let bytes = 0;
      while (bytes < 20_000_000) bytes += (await fast.read()).length;
      expect(board.asked).toHaveLength(1);
    } finally {
      frame = small;
    }
  });
});

describe("the login", () => {
  const byName = (name: string, port: number) => `http://${name}:${port}/stream`;

  it("goes to another port of the same host, and to no other host", async () => {
    cam.handle = locked(cam.jpeg);
    board.handle = locked(video);
    const url = `http://cam.example:${cam.port}/snap.jpg`;
    const { id } = await add({ url, login: LOGIN, live_url: byName("cam.example", board.port) });
    expect((await watch(id)).res.status).toBe(200);
    expect(board.asked.map((a) => a.authorization)).toEqual([undefined, basic]);

    board.asked.length = 0;
    const other = { url, login: LOGIN, live_url: byName("other.example", board.port) };
    expect(reasonOf(await api("POST", "/api/cameras/test-live", other))).toEqual({ reason: "live_login_host" });
    const kept = { ...other, login: { kind: "keep" } };
    const refused = await api("PUT", `/api/equipment/${id}/camera`, kept);
    expect(reasonOf(refused)).toEqual({ reason: "live_login_host", live: true });
    const token = { ...other, login: { kind: "token", token: "tok-secret" } };
    await api("POST", "/api/cameras/test-live", token);
    expect(board.asked.map((a) => a.authorization)).toEqual([undefined, undefined, undefined]);
    // Nothing was saved, and the one who watches still does.
    expect((await detail(id)).live_url).toBe(byName("cam.example", board.port));
    expect(playing.size).toBe(1);
  });

  it("isn't kept for another picture address, whatever the live one is", async () => {
    cam.handle = locked(cam.jpeg);
    const { id } = await add({ login: LOGIN });
    const moved = { equipment_id: id, url: `${board.origin}/snap.jpg`, login: { kind: "keep" }, live_url: live() };
    expect(reasonOf(await api("POST", "/api/cameras/test-live", moved))).toEqual({ reason: "login_missing" });
    expect(board.asked).toEqual([]);
  });

  it("is sent once when refused, until it is tested again", async () => {
    cam.handle = locked(cam.jpeg);
    board.handle = locked(video);
    const { id } = await add({ login: LOGIN });
    board.handle = (_req, res) => res.writeHead(401, { "www-authenticate": 'Basic realm="x"' }).end();
    const path = `/api/equipment/${id}/camera/stream`;
    expect(reasonOf(await api("GET", path))).toEqual({ reason: "login_refused" });
    const asked = board.asked.length;
    expect(reasonOf(await api("GET", path))).toEqual({ reason: "login_refused" });
    expect(board.asked).toHaveLength(asked);
    // Its pictures go on.
    expect((await detail(id)).state).toBe("ok");
    board.handle = locked(video);
    const same = { equipment_id: id, ...connection({ login: { kind: "keep" } }) };
    expect((await api("POST", "/api/cameras/test-live", same)).statusCode).toBe(200);
    expect((await watch(id)).res.status).toBe(200);
  });
});

describe("testing and saving a live address", () => {
  it("gives the first picture as a JPEG of its own", async () => {
    const res = await api("POST", "/api/cameras/test-live", connection());
    expect([res.statusCode, res.headers["content-type"]]).toEqual([200, "image/jpeg"]);
    expect(res.rawPayload.includes("camera-owner-name")).toBe(false);
    await vi.waitFor(() => expect(playing.size).toBe(0));
  });

  it("uses the video that plays for the saved address", async () => {
    const { id } = await add();
    await watch(id);
    const same = { equipment_id: id, ...connection({ login: { kind: "keep" } }) };
    expect((await api("POST", "/api/cameras/test-live", same)).statusCode).toBe(200);
    expect(board.asked).toHaveLength(1);
  });

  it("refuses what only looks like a JPEG", async () => {
    board.handle = (_req, res) => {
      res.writeHead(200, { "content-type": "multipart/x-mixed-replace; boundary=f" });
      res.write(Buffer.concat([part(Buffer.from([0xff, 0xd8, 0xff, 1, 2, 3, 0xff, 0xd9])), Buffer.from("--f\r\n")]));
    };
    expect(reasonOf(await api("POST", "/api/cameras/test-live", connection()))).toEqual({ reason: "bad_image" });
  });

  it("saves only an address that plays", async () => {
    const { id } = await add({ live_url: null });
    board.handle = (_req, res) => res.writeHead(404).end();
    const res = await api("PUT", `/api/equipment/${id}/camera`, connection());
    expect([res.statusCode, reasonOf(res)]).toEqual([422, { reason: "error_answer", live: true }]);
    const made = await api("POST", "/api/cameras", {
      location_id: await room(),
      name: "Not saved",
      power: "none",
      connection: connection(),
    });
    expect(made.statusCode).toBe(422);
    expect((await detail(id)).live_url).toBeNull();
    board.handle = video;
    await ok("PUT", `/api/equipment/${id}/camera`, connection());
    expect((await detail(id)).live_url).toBe(live());
  });

  it("takes home network addresses only, and says what RTSP is", async () => {
    const test = (live_url: string) => api("POST", "/api/cameras/test-live", connection({ live_url }));
    expect(reasonOf(await test("http://8.8.8.8/stream"))).toEqual({ reason: "address_refused" });
    const rtsp = await test("rtsp://192.168.1.40:554/stream1");
    expect([rtsp.statusCode, rtsp.body.includes("This is an RTSP address")]).toEqual([400, true]);
    expect((await test("http://a:b@192.168.1.40/stream")).statusCode).toBe(400);
  });
});

it("doesn't hold a shutdown", async () => {
  // Its own app: test clients leave unused connections to the other one, which hold it for a while.
  const own = await makeApp();
  const o = careApi(() => own);
  const body = { location_id: await o.room(), name: "Cam", power: "none", connection: connection() };
  const made = await o.ok("POST", "/api/cameras", body, 201);
  const a = await watch(made.id, {}, own);
  const closed = own.close();
  expect(await a.ended()).toBe(true);
  await closed;
}, 10_000);

it("opens no camera connection once it shuts down", async () => {
  const video = new LiveVideo();
  video.endAll();
  const play = vi.fn();
  await expect(video.watch("id", "key", play, {} as Viewer)).rejects.toMatchObject({ statusCode: 503 });
  expect(play).not.toHaveBeenCalled();
});
