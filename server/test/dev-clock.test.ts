import { and, eq, like, ne } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { clockIsVirtual } from "../src/clock.js";
import { loadConfig } from "../src/config.js";
import { careRule, node, notifyLog } from "../src/db/schema.js";
import { DevClock } from "../src/dev/clock.js";
import { createScheduler, type Scheduler } from "../src/notify/scheduler.js";
import { careApi } from "./careHelpers.js";
import { type Fake, startFake } from "./fakeHttp.js";
import { makeTestApp, type TestApp } from "./helpers.js";

const quiet = { info() {}, warn() {}, error() {}, debug() {} } as never;

describe("development clock off (the default)", () => {
  let t: TestApp;
  const { api } = careApi(() => t);
  beforeAll(async () => {
    t = await makeTestApp();
  });
  afterAll(() => t?.close());

  it("has no routes and leaves the real clock in use", async () => {
    expect(t.app.devClock).toBeNull();
    expect(clockIsVirtual()).toBe(false);
    expect((await api("GET", "/api/dev/clock")).statusCode).toBe(404);
    expect((await api("POST", "/api/dev/clock/set", { now: "2027-01-01T00:00:00Z" })).statusCode).toBe(404);
    expect((await api("POST", "/api/dev/clock/advance", { to: "2027-01-02T00:00:00Z" })).statusCode).toBe(404);
  });

  it("is off unless RHIZEL_DEV_CLOCK is 1", () => {
    const env = {
      DATABASE_URL: "postgres://x",
      SESSION_SECRET: "s".repeat(32),
      APP_PASSWORD_HASH: "h",
      PUBLIC_BASE_URL: "https://x.example.test",
    };
    expect(loadConfig(env).devClock).toBe(false);
    expect(loadConfig({ ...env, RHIZEL_DEV_CLOCK: "0" }).devClock).toBe(false);
    expect(loadConfig({ ...env, RHIZEL_DEV_CLOCK: "1" }).devClock).toBe(true);
    expect(() => loadConfig({ ...env, RHIZEL_DEV_CLOCK: "yes" })).toThrow(/RHIZEL_DEV_CLOCK/);
  });
});

describe("DevClock", () => {
  it("runs on at real speed from the time it was set", async () => {
    let real = 1_000_000;
    const c = new DevClock(() => real);
    await c.set(new Date("2027-01-01T00:00:00Z"));
    real += 90_000;
    expect(c.now().toISOString()).toBe("2027-01-01T00:01:30.000Z");
  });

  it("never goes back: not by a set, not when the host clock steps back, not before real time", async () => {
    let real = Date.parse("2026-06-01T00:00:00Z");
    const c = new DevClock(() => real);
    await expect(c.set(new Date("2026-05-31T23:59:59Z"))).rejects.toThrow(/can't go back/);
    await c.set(new Date("2027-01-01T00:00:00Z"));
    await expect(c.set(new Date("2026-12-31T23:59:59Z"))).rejects.toThrow(/can't go back/);
    real += 60_000;
    expect(c.now().toISOString()).toBe("2027-01-01T00:01:00.000Z");
    real -= 3_600_000;
    expect(c.now().toISOString()).toBe("2027-01-01T00:01:00.000Z");
  });

  it("advances in steps, ticking at each step in time order, the last one partial", async () => {
    const real = 0;
    const c = new DevClock(() => real);
    await c.set(new Date("2027-01-01T00:00:00Z"));
    const ticks: string[] = [];
    c.attach(async (now, opts) => {
      expect(opts).toEqual({ catchUp: true });
      expect(c.now().getTime()).toBe(now.getTime());
      ticks.push(now.toISOString());
    });
    expect(await c.advance(new Date("2027-01-01T02:30:00Z"), 60)).toBe(3);
    expect(ticks).toEqual(["2027-01-01T01:00:00.000Z", "2027-01-01T02:00:00.000Z", "2027-01-01T02:30:00.000Z"]);
    expect(c.now().toISOString()).toBe("2027-01-01T02:30:00.000Z");
    expect(await c.advance(new Date("2027-01-01T02:30:00Z"))).toBe(0);
  });
});

describe("development clock on", () => {
  let t: TestApp;
  let fake: Fake;
  let scheduler: Scheduler | undefined;
  const { api, ok, room, pot } = careApi(() => t);
  beforeAll(async () => {
    fake = await startFake();
    t = await makeTestApp({ devClock: true });
  });
  afterEach(async () => {
    await scheduler?.stop();
    scheduler = undefined;
    t.app.devClock!.attach(async () => {});
  });
  afterAll(async () => {
    await t?.close();
    await fake?.close();
  });

  it("is in use, and starts at the real time", async () => {
    expect(clockIsVirtual()).toBe(true);
    const r = await ok("GET", "/api/dev/clock");
    expect(r.advancing).toBe(false);
    expect(Math.abs(Date.parse(r.now) - Date.now())).toBeLessThan(5_000);
  });

  it("needs a login", async () => {
    const res = await t.app.inject({ method: "GET", url: "/api/dev/clock" });
    expect(res.statusCode).toBe(401);
  });

  it("30 days of advancing sends the digests real time would: once a day at the digest time, louder when late", async () => {
    t.app.config.appriseUrl = `${fake.url}/apprise`;
    await ok("PATCH", "/api/settings", { timezone: "Europe/Warsaw", escalate_after_days: 3 });
    await ok(
      "POST",
      "/api/notify/targets",
      { name: "Gotify", url: "gotifys://g.example.test/tok", topics: ["digest"], enabled: true },
      201,
    );
    await ok("POST", "/api/dev/clock/set", { now: "2027-01-01T00:00:00Z" });

    // Made at the dev clock's time: a custom reminder every 5 days (it reminds with nothing growing), alone.
    const sys = await pot(await room());
    await t.db.update(careRule).set({ enabled: false }).where(eq(careRule.scopeId, sys.id));
    await ok(
      "POST",
      "/api/care/rules",
      { scope_type: "system", scope_id: sys.id, kind: "custom", every_days: 5, text: "Mist the fern" },
      201,
    );
    const custom = (
      await t.db
        .select()
        .from(careRule)
        .where(and(eq(careRule.scopeId, sys.id), eq(careRule.kind, "custom")))
    )[0]!;
    expect(custom.anchorAt.getTime() - Date.parse("2027-01-01T00:00:00Z")).toBeLessThan(5_000);
    const [task] = (await ok("GET", "/api/tasks?days=10")) as { due: string; text: string }[];
    expect(task).toMatchObject({ due: "2027-01-06", text: "Mist the fern" });

    scheduler = createScheduler(
      { db: t.db, config: t.app.config, log: quiet, lock: t.app.backupLock, rules: () => t.app.rules },
      24 * 3_600_000,
    );
    t.app.devClock!.attach(scheduler.runAt);
    fake.requests.length = 0;
    const r = await ok("POST", "/api/dev/clock/advance", { to: "2027-01-31T00:00:00Z", stepMinutes: 60 });
    expect(r.steps).toBe(720);

    // One digest decision a day, each at 08:00 Warsaw (07:00 UTC in winter): nothing due before the 6th.
    const logs = (await t.db.select().from(notifyLog).where(like(notifyLog.key, "digest:%"))).sort((a, b) =>
      a.key.localeCompare(b.key),
    );
    const days = Array.from({ length: 30 }, (_, i) => `2027-01-${String(i + 1).padStart(2, "0")}`);
    expect(logs.map((l) => l.key)).toEqual(days.map((d) => `digest:${d}`));
    // Steps start from the clock's time when the advance began (00:00 plus the real time spent seeding).
    for (const l of logs) {
      const off = l.updatedAt.getTime() - Date.parse(`${l.key.slice(7)}T07:00:00Z`);
      expect(off).toBeGreaterThanOrEqual(0);
      expect(off).toBeLessThan(5_000);
    }
    expect(logs.map((l) => l.state)).toEqual(days.map((d) => (d < "2027-01-06" ? "empty" : "sent")));

    // Sent from the 6th, 25 in all; "late" (a warning) once it's 3 days late, from the 9th.
    const sent = fake.requests
      .filter((q) => q.path === "/apprise/notify/")
      .map((q) => JSON.parse(q.body) as { title: string; type: string; body: string });
    expect(sent).toHaveLength(25);
    expect(sent.map((m) => m.type)).toEqual(days.slice(5).map((d) => (d < "2027-01-09" ? "info" : "warning")));
    expect(sent[0]!.title).toBe("1 to do today");
    expect(sent[0]!.body).toMatch(/^Mist the fern/);
    expect(sent.at(-1)!.title).toBe("1 to do today · 1 late");

    // Requests read the same clock: the reminder is 24 days late on the 30th... and the 31st has begun.
    const [late] = (await ok("GET", "/api/tasks?days=0")) as { due: string; state: string; late_days: number }[];
    expect(late).toMatchObject({ due: "2027-01-06", state: "overdue", late_days: 25 });

    // The daily backup ran each day too, the newest 14 kept.
    const backups = await ok("GET", "/api/backups");
    expect(backups.files).toHaveLength(14);
    expect(backups.last).toMatchObject({ ok: true });
    expect(Date.parse(backups.last.at)).toBeGreaterThanOrEqual(Date.parse("2027-01-30T00:00:00Z"));

    // Nothing else reminded: the pot's own rules stayed off.
    expect(
      await t.db
        .select()
        .from(careRule)
        .where(and(eq(careRule.scopeId, sys.id), ne(careRule.kind, "custom"), eq(careRule.enabled, true))),
    ).toEqual([]);
  }, 300_000);

  // The clock only moves forward, so the tests below each start later than the one before.
  it("set: takes an ISO time, only forward, and runs nothing", async () => {
    expect((await api("POST", "/api/dev/clock/set", { now: "tomorrow" })).statusCode).toBe(400);
    expect((await api("POST", "/api/dev/clock/set", {})).statusCode).toBe(400);
    const r = await ok("POST", "/api/dev/clock/set", { now: "2027-02-01T12:00:00+01:00" });
    expect(Date.parse(r.now) - Date.parse("2027-02-01T11:00:00Z")).toBeLessThan(5_000);
    expect((await api("POST", "/api/dev/clock/set", { now: "2027-02-01T10:00:00Z" })).statusCode).toBe(409);
    expect((await api("POST", "/api/dev/clock/set", { now: "2020-01-01T00:00:00Z" })).statusCode).toBe(409);
    const still = await ok("GET", "/api/dev/clock");
    expect(Date.parse(still.now) - Date.parse("2027-02-01T11:00:00Z")).toBeLessThan(5_000);
  });

  it("advance: checks its input and never goes back", async () => {
    await ok("POST", "/api/dev/clock/set", { now: "2027-03-01T00:00:00Z" });
    const bad = async (body: object, status: number) =>
      expect((await api("POST", "/api/dev/clock/advance", body)).statusCode).toBe(status);
    await bad({}, 400);
    await bad({ to: "soon" }, 400);
    await bad({ to: "2027-03-02T00:00:00Z", stepMinutes: 0 }, 400);
    await bad({ to: "2027-03-02T00:00:00Z", stepMinutes: 1.5 }, 400);
    await bad({ to: "2027-02-28T00:00:00Z" }, 409);
    // 200 days in 1-minute steps is more than 100,000 steps; 500 days is more than 400 days.
    await bad({ to: "2027-09-17T00:00:00Z", stepMinutes: 1 }, 400);
    await bad({ to: "2028-07-14T00:00:00Z", stepMinutes: 1440 }, 400);
    const r = await ok("POST", "/api/dev/clock/advance", { to: "2027-03-01T06:00:00Z" });
    expect(r.steps).toBe(6);
    expect(Date.parse(r.now) - Date.parse("2027-03-01T06:00:00Z")).toBeLessThan(5_000);
  });

  it("advance: a second one while the first runs is refused", async () => {
    await ok("POST", "/api/dev/clock/set", { now: "2027-04-01T00:00:00Z" });
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    t.app.devClock!.attach(() => gate);
    const first = api("POST", "/api/dev/clock/advance", { to: "2027-04-01T02:00:00Z" });
    await expect.poll(async () => (await ok("GET", "/api/dev/clock")).advancing).toBe(true);
    expect((await api("POST", "/api/dev/clock/advance", { to: "2027-04-01T03:00:00Z" })).statusCode).toBe(409);
    expect((await api("POST", "/api/dev/clock/set", { now: "2027-04-01T03:00:00Z" })).statusCode).toBe(409);
    release();
    expect((await first).json()).toMatchObject({ steps: 2 });
    expect((await ok("GET", "/api/dev/clock")).advancing).toBe(false);
  });

  it("doesn't move while a real node is on the system", async () => {
    await ok("POST", "/api/dev/clock/set", { now: "2027-05-01T00:00:00Z" });
    await t.db.insert(node).values({ id: "rz-unit-c10c00", role: "unit" });
    const set = await api("POST", "/api/dev/clock/set", { now: "2027-05-02T00:00:00Z" });
    expect(set.statusCode).toBe(409);
    expect(set.json().error.message).toMatch(/real node/);
    expect((await api("POST", "/api/dev/clock/advance", { to: "2027-05-02T00:00:00Z" })).statusCode).toBe(409);
    expect(Date.parse((await ok("GET", "/api/dev/clock")).now) - Date.parse("2027-05-01T00:00:00Z")).toBeLessThan(
      5_000,
    );
    // A simulated node, or a removed real one, doesn't count.
    await t.db.update(node).set({ simulated: true }).where(eq(node.id, "rz-unit-c10c00"));
    await ok("POST", "/api/dev/clock/set", { now: "2027-05-02T00:00:00Z" });
    await t.db.update(node).set({ simulated: false, removedAt: new Date() }).where(eq(node.id, "rz-unit-c10c00"));
    expect((await ok("POST", "/api/dev/clock/advance", { to: "2027-05-02T03:00:00Z" })).steps).toBe(3);
  });
});
