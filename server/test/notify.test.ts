import { createECDH, randomBytes } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { pushDevice } from "../src/db/schema.js";
import { pingHeartbeat } from "../src/notify/channels.js";
import { dispatch } from "../src/notify/dispatch.js";
import { makeTick } from "../src/notify/scheduler.js";
import { careApi } from "./careHelpers.js";
import { type Fake, startFake } from "./fakeHttp.js";
import { makeTestApp, type TestApp } from "./helpers.js";

let t: TestApp;
let fake: Fake;
const { api, ok } = careApi(() => t);
beforeAll(async () => {
  fake = await startFake();
});
afterAll(async () => {
  await fake?.close();
  await t?.close();
});
beforeEach(async () => {
  await t?.close();
  t = await makeTestApp();
  t.app.config.appriseUrl = `${fake.url}/apprise`;
  fake.requests.length = 0;
  fake.reply(200);
  fake.answer(null);
});

const target = (name: string, topics: string[], url = `discord://1/${name.replaceAll(" ", "-")}-secret`) =>
  ok("POST", "/api/notify/targets", { name, url, topics, enabled: true }, 201);
const appriseCalls = () => fake.requests.filter((r) => r.path === "/apprise/notify/").map((r) => JSON.parse(r.body));
const keys = () => ({
  p256dh: createECDH("prime256v1").generateKeys().toString("base64url"),
  auth: randomBytes(16).toString("base64url"),
});
const msg = (topic: "digest" | "urgent") => ({
  title: "T",
  body: "B",
  url: "https://hydro.example.test/",
  level: "normal" as const,
  tag: "x",
  topic,
});

describe("apprise services", () => {
  it("targets need Apprise", async () => {
    t.app.config.appriseUrl = undefined;
    expect((await ok("GET", "/api/notify")).apprise).toEqual({ available: false });
    const res = await api("POST", "/api/notify/targets", {
      name: "Phone",
      url: "ntfy://topic",
      topics: ["digest"],
      enabled: true,
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.message).toBe("Apprise isn't set up on the server");
  });

  it("a target test goes through Apprise", async () => {
    const a = await target("Gotify", ["urgent"], "gotifys://gotify.example.test/tok");
    await ok("POST", `/api/notify/targets/${a.id}/test`, undefined, 204);
    const [call] = appriseCalls();
    expect(call).toMatchObject({
      urls: "gotifys://gotify.example.test/tok",
      title: "Test from Rhizel",
      type: "info",
      format: "text",
    });
    expect(call.body).toBe(
      "If you can read this, notifications work.\n\nhttps://hydro.example.test/settings/notifications",
    );
    const view = await ok("GET", "/api/notify");
    expect(view.apprise).toEqual({ available: true });
    expect(view.targets[0]).toMatchObject({
      id: a.id,
      name: "Gotify",
      scheme: "gotifys",
      topics: ["urgent"],
      enabled: true,
      status: { ok_at: expect.any(String), error: null },
    });
  });

  it("the URL is never returned", async () => {
    await target("Discord", ["digest"]);
    const res = await api("GET", "/api/notify");
    expect(res.body).not.toContain("Discord-secret");
    expect(res.json().targets[0].scheme).toBe("discord");
    const bad = await api("POST", "/api/notify/targets", {
      name: "x",
      url: "not a link",
      topics: ["digest"],
      enabled: true,
    });
    expect(bad.statusCode).toBe(400);
  });

  it("editing without the URL keeps it", async () => {
    const a = await target("Discord", ["digest"]);
    await ok("PATCH", `/api/notify/targets/${a.id}`, { name: "Discord general", topics: ["*"] });
    await ok("POST", `/api/notify/targets/${a.id}/test`, undefined, 204);
    expect(appriseCalls()[0].urls).toBe("discord://1/Discord-secret");
    expect((await ok("GET", "/api/notify")).targets[0]).toMatchObject({ name: "Discord general", topics: ["*"] });
    await ok("DELETE", `/api/notify/targets/${a.id}`, undefined, 204);
    expect((await ok("GET", "/api/notify")).targets).toEqual([]);
  });

  it("each target gets only its topics", async () => {
    await target("A", ["urgent"]);
    await target("B", ["digest"]);
    await target("C", ["*"]);
    const off = await target("D", ["*"]);
    await ok("PATCH", `/api/notify/targets/${off.id}`, { enabled: false });
    const r = await dispatch(t.db, t.app.config, msg("digest"));
    expect(
      appriseCalls()
        .map((c) => c.urls)
        .sort(),
    ).toEqual(["discord://1/B-secret", "discord://1/C-secret"]);
    expect(Object.values(r)).toEqual(["ok", "ok"]);
  });

  it("push devices choose topics too", async () => {
    const [d] = await t.db
      .insert(pushDevice)
      .values({ endpoint: `${fake.url}/push/1`, ...keys() })
      .returning();
    await ok("PATCH", `/api/notify/push/devices/${d!.id}`, { topics: ["urgent"] });
    expect((await ok("GET", "/api/notify")).push.devices[0].topics).toEqual(["urgent"]);
    fake.reply(201);
    await dispatch(t.db, t.app.config, msg("digest"));
    expect(fake.requests.filter((x) => x.path === "/push/1")).toEqual([]);
    await dispatch(t.db, t.app.config, msg("urgent"));
    expect(fake.requests.filter((x) => x.path === "/push/1")).toHaveLength(1);
  });

  it("a failed Apprise send says why", async () => {
    const a = await target("Gotify", ["*"]);
    fake.reply(424, "/apprise/notify/");
    const res = await api("POST", `/api/notify/targets/${a.id}/test`);
    expect(res.statusCode).toBe(502);
    expect(res.json().error).toEqual({ code: "send_failed", message: "Apprise answered 424" });
    expect((await ok("GET", "/api/notify")).targets[0].status).toMatchObject({
      ok_at: null,
      error: "Apprise answered 424",
    });
  });

  it("push_ready needs a working destination for alerts", async () => {
    const a = await target("Digest only", ["digest"]);
    await ok("POST", `/api/notify/targets/${a.id}/test`, undefined, 204);
    expect((await ok("GET", "/api/notify")).push_ready).toBe(false);
    const b = await target("Alerts", ["urgent"]);
    await ok("POST", `/api/notify/targets/${b.id}/test`, undefined, 204);
    expect((await ok("GET", "/api/notify")).push_ready).toBe(true);
  });

  it("push_ready ignores services while Apprise isn't set up", async () => {
    const a = await target("Alerts", ["urgent"]);
    await ok("POST", `/api/notify/targets/${a.id}/test`, undefined, 204);
    t.app.config.appriseUrl = undefined;
    expect((await ok("GET", "/api/notify")).push_ready).toBe(false);
  });
});

describe("heartbeat", () => {
  it("heartbeat saves and hides its links", async () => {
    await ok("PUT", "/api/notify/heartbeat", {
      enabled: true,
      url: `${fake.url}/hb/secret-1`,
      fail_url: `${fake.url}/hb/secret-1/fail`,
      every_min: 2,
    });
    const res = await api("GET", "/api/notify");
    expect(res.body).not.toContain("secret-1");
    expect(res.json().heartbeat).toMatchObject({
      enabled: true,
      host: new URL(fake.url).host,
      fail_set: true,
      every_min: 2,
    });
    await ok("POST", "/api/notify/heartbeat/test", undefined, 204);
    expect(fake.requests.at(-1)).toMatchObject({ method: "GET", path: "/hb/secret-1" });
    expect((await api("PUT", "/api/notify/heartbeat", { enabled: true, every_min: 0 })).statusCode).toBe(400);
  });

  it("heartbeat pings every N minutes", async () => {
    await ok("PUT", "/api/notify/heartbeat", { enabled: true, url: `${fake.url}/hb`, every_min: 2 });
    const log = { info() {}, warn() {}, error() {} } as never;
    const tick = makeTick({ db: t.db, config: t.app.config, log, lock: t.app.backupLock });
    const t0 = new Date("2026-11-23T10:00:00Z").getTime();
    for (const m of [0, 1, 2, 3]) {
      await tick(new Date(t0 + m * 60_000));
      await new Promise((r) => setTimeout(r, 100)); // the ping runs in the background
    }
    expect(fake.requests.filter((r) => r.path === "/hb")).toHaveLength(2);
  });

  it("heartbeat off sends nothing", async () => {
    await ok("PUT", "/api/notify/heartbeat", { enabled: false, url: `${fake.url}/hb` });
    const tick = makeTick({
      db: t.db,
      config: t.app.config,
      log: { info() {}, warn() {}, error() {} } as never,
      lock: t.app.backupLock,
    });
    await tick(new Date());
    expect(fake.requests.filter((r) => r.path === "/hb")).toEqual([]);
  });

  const noWait = async () => {};
  const hbCalls = () => fake.requests.filter((r) => r.path === "/hb").length;

  it("heartbeat has timeout and retry defaults", async () => {
    await ok("PUT", "/api/notify/heartbeat", { enabled: true, url: `${fake.url}/hb` });
    expect((await ok("GET", "/api/notify")).heartbeat).toMatchObject({
      every_min: 5,
      timeout_s: 10,
      retries: 2,
      retry_delay_s: 30,
    });
    for (const bad of [{ timeout_s: 0 }, { retries: 6 }, { retry_delay_s: 301 }])
      expect((await api("PUT", "/api/notify/heartbeat", { enabled: true, ...bad })).statusCode).toBe(400);
  });

  it("heartbeat retries a failed ping", async () => {
    await ok("PUT", "/api/notify/heartbeat", { enabled: true, url: `${fake.url}/hb`, retries: 2, retry_delay_s: 30 });
    let n = 0;
    fake.answer((r) => (r.path === "/hb" ? (++n <= 2 ? 500 : 200) : undefined));
    const waits: number[] = [];
    await pingHeartbeat(t.db, { sleep: async (ms) => void waits.push(ms) });
    expect(hbCalls()).toBe(3);
    expect(waits).toEqual([30_000, 30_000]);
    expect((await ok("GET", "/api/notify")).heartbeat.status).toMatchObject({ ok_at: expect.any(String), error: null });
  });

  it("heartbeat gives up after its retries", async () => {
    await ok("PUT", "/api/notify/heartbeat", { enabled: true, url: `${fake.url}/hb`, retries: 1 });
    fake.reply(503, "/hb");
    await expect(pingHeartbeat(t.db, { sleep: noWait })).rejects.toThrow("The heartbeat link answered 503");
    expect(hbCalls()).toBe(2);
    expect((await ok("GET", "/api/notify")).heartbeat.status.error).toBe("The heartbeat link answered 503");
  });

  it("Ping now tries once", async () => {
    await ok("PUT", "/api/notify/heartbeat", { enabled: true, url: `${fake.url}/hb`, retries: 2, retry_delay_s: 1 });
    fake.reply(500, "/hb");
    const res = await api("POST", "/api/notify/heartbeat/test");
    expect(res.statusCode).toBe(502);
    expect(hbCalls()).toBe(1);
  });

  it("heartbeat times out", async () => {
    await ok("PUT", "/api/notify/heartbeat", { enabled: true, url: `${fake.url}/hb`, timeout_s: 1, retries: 0 });
    fake.slow("/hb", 1500);
    try {
      await expect(pingHeartbeat(t.db, { sleep: noWait })).rejects.toThrow("The heartbeat link didn't answer in 1 s");
    } finally {
      fake.slow("/hb", 0);
    }
  });

  it("a slow heartbeat doesn't hold up the tick", async () => {
    await ok("PUT", "/api/notify/heartbeat", { enabled: true, url: `${fake.url}/hb`, timeout_s: 5, retries: 0 });
    fake.slow("/hb", 1500);
    try {
      const tick = makeTick({
        db: t.db,
        config: t.app.config,
        log: { info() {}, warn() {}, error() {} } as never,
        lock: t.app.backupLock,
      });
      const started = Date.now();
      await tick(new Date());
      expect(Date.now() - started).toBeLessThan(1000);
      await expect.poll(() => hbCalls(), { timeout: 3000 }).toBe(1);
    } finally {
      fake.slow("/hb", 0);
    }
  });

  it("a failing fail link isn't the heartbeat's status", async () => {
    await ok("PUT", "/api/notify/heartbeat", {
      enabled: true,
      url: `${fake.url}/hb`,
      fail_url: `${fake.url}/hb/fail`,
      retries: 0,
    });
    await pingHeartbeat(t.db, { sleep: noWait });
    fake.reply(500, "/hb/fail");
    await expect(pingHeartbeat(t.db, { fail: true, sleep: noWait })).rejects.toThrow("answered 500");
    expect((await ok("GET", "/api/notify")).heartbeat.status).toMatchObject({ ok_at: expect.any(String), error: null });
  });

  it("a ping that ends after the link changed leaves the new link's status alone", async () => {
    await ok("PUT", "/api/notify/heartbeat", { enabled: true, url: `${fake.url}/hb`, timeout_s: 5, retries: 0 });
    fake.slow("/hb", 500);
    try {
      const ping = pingHeartbeat(t.db, { sleep: noWait });
      await expect.poll(() => hbCalls()).toBe(1);
      await ok("PUT", "/api/notify/heartbeat", { enabled: true, url: `${fake.url}/hb2`, every_min: 7 });
      await ping;
    } finally {
      fake.slow("/hb", 0);
    }
    expect((await ok("GET", "/api/notify")).heartbeat).toMatchObject({
      every_min: 7,
      status: { ok_at: null, error: null },
    });
  });
});
