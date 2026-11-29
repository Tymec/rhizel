import { and, eq, ne } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { careRule, notifyLog } from "../src/db/schema.js";
import { runDigest } from "../src/notify/digest.js";
import { startScheduler } from "../src/notify/scheduler.js";
import { careApi } from "./careHelpers.js";
import { type Fake, startFake } from "./fakeHttp.js";
import { makeTestApp, type TestApp } from "./helpers.js";

let t: TestApp;
let fake: Fake;
const {
  ok,
  room,
  growing: { tote },
} = careApi(() => t);
beforeAll(async () => {
  fake = await startFake();
});
afterAll(async () => {
  await fake?.close();
});
// A fresh database per test: task counts in the digest stay exact.
// Two Apprise services ("gotify" and "discord") and a heartbeat with a fail link, all on the local fake.
beforeEach(async () => {
  await t?.close();
  t = await makeTestApp({ species: true });
  t.app.config.appriseUrl = `${fake.url}/apprise`;
  fake.requests.length = 0;
  fake.reply(200);
  fake.answer(null);
  await ok("PATCH", "/api/settings", { timezone: "Europe/Warsaw" });
  await ok(
    "POST",
    "/api/notify/targets",
    { name: "Gotify", url: "gotifys://g.example.test/tok", topics: ["*"], enabled: true },
    201,
  );
  await ok(
    "POST",
    "/api/notify/targets",
    { name: "Discord", url: "discord://1/abc", topics: ["digest"], enabled: true },
    201,
  );
  await ok("PUT", "/api/notify/heartbeat", {
    enabled: true,
    url: `${fake.url}/hc`,
    fail_url: `${fake.url}/hc/fail`,
    every_min: 5,
  });
});
afterAll(() => t?.close());

const DAY = 86_400_000;
/** A system whose top_up is `late` days late at `now`. */
async function lateTopUp(now: Date, late: number) {
  const sys = await tote(await room());
  await t.db
    .update(careRule)
    .set({ everyDays: 3, anchorAt: new Date(now.getTime() - (3 + late) * DAY) })
    .where(and(eq(careRule.scopeId, sys.id), eq(careRule.kind, "top_up")));
  // keep the system's other rules out of today's digest
  await t.db
    .update(careRule)
    .set({ anchorAt: new Date(now.getTime() + 30 * DAY) })
    .where(and(eq(careRule.scopeId, sys.id), ne(careRule.kind, "top_up")));
  return sys;
}
const run = (iso: string) => runDigest(t.db, t.app.config, new Date(iso));
const sent = (path: string) => fake.requests.filter((r) => r.path === path);
const calls = () =>
  sent("/apprise/notify/").map(
    (r) => JSON.parse(r.body) as { urls: string; title: string; body: string; type: string },
  );
/** The Apprise calls that went to one service. */
const gotify = () => calls().filter((c) => c.urls.startsWith("gotifys://"));
const discord = () => calls().filter((c) => c.urls.startsWith("discord://"));

describe("daily digest", () => {
  it("nothing before the digest time", async () => {
    await lateTopUp(new Date("2026-11-23T07:00:00Z"), 1);
    expect(await run("2026-11-23T06:59:00Z")).toBe("not_yet"); // 07:59 Warsaw
    expect(fake.requests).toEqual([]);
  });

  it("digest is sent once a day", async () => {
    await lateTopUp(new Date("2026-11-23T07:00:00Z"), 1);
    expect(await run("2026-11-23T07:00:00Z")).toBe("sent");
    expect(gotify()[0]).toMatchObject({
      title: "1 to do today",
      body: `Top up · Tote · 1 d late\n\nhttps://hydro.example.test/?task=${gotify()[0]!.body.split("?task=")[1]}`,
      type: "info",
    });
    expect(discord()).toHaveLength(1);
    expect(await run("2026-11-23T07:01:00Z")).toBe("done_today");
    expect(await runDigest(t.db, t.app.config, new Date("2026-11-23T12:00:00Z"))).toBe("done_today");
    expect(gotify()).toHaveLength(1);
    expect(await run("2026-11-24T07:00:00Z")).toBe("sent");
    expect(gotify()).toHaveLength(2);
  });

  it("digest is sent once at local time on a DST day", async () => {
    await lateTopUp(new Date("2026-10-25T07:00:00Z"), 1);
    expect(await run("2026-10-25T06:59:00Z")).toBe("not_yet");
    expect(await run("2026-10-25T07:00:00Z")).toBe("sent");
  });

  it("digest is sent once at local time on the spring DST day", async () => {
    // 2027-03-28: Warsaw goes from +1 to +2 at 01:00 UTC, so 08:00 local is 06:00 UTC.
    await lateTopUp(new Date("2027-03-28T06:00:00Z"), 1);
    expect(await run("2027-03-28T05:59:00Z")).toBe("not_yet");
    expect(await run("2027-03-28T06:00:00Z")).toBe("sent");
    expect(await run("2027-03-28T07:00:00Z")).toBe("done_today");
    expect(gotify()).toHaveLength(1);
  });

  it("quiet hours move it", async () => {
    await ok("PATCH", "/api/settings", { digest_time: "06:00" });
    await lateTopUp(new Date("2026-11-23T06:00:00Z"), 1);
    expect(await run("2026-11-23T05:30:00Z")).toBe("not_yet"); // 06:30 Warsaw, quiet until 07:00
    expect(await run("2026-11-23T06:00:00Z")).toBe("sent");
  });

  it("an empty day sends nothing", async () => {
    expect(await run("2026-11-23T07:00:00Z")).toBe("empty");
    expect(calls()).toEqual([]);
    expect(await run("2026-11-23T08:00:00Z")).toBe("done_today");
  });

  it("long overdue raises the priority", async () => {
    await lateTopUp(new Date("2026-11-23T07:00:00Z"), 4);
    expect(await run("2026-11-23T07:00:00Z")).toBe("sent");
    expect(gotify()[0]).toMatchObject({ title: "1 to do today · 1 late", type: "warning" });
  });

  it("one channel failing doesn't stop the others", async () => {
    await lateTopUp(new Date("2026-11-23T07:00:00Z"), 1);
    fake.answer((r) => (r.body.includes("gotifys://") ? 500 : undefined));
    expect(await run("2026-11-23T07:00:00Z")).toBe("sent");
    expect(discord()).toHaveLength(1);
    const targets = (await ok("GET", "/api/notify")).targets as { name: string; status: { error: string | null } }[];
    expect(targets.find((x) => x.name === "Gotify")!.status.error).toBe("Apprise answered 500");
    expect(sent("/hc/fail")).toEqual([]);
  });

  it("all channels failing retries and reports", async () => {
    await lateTopUp(new Date("2026-11-23T07:00:00Z"), 1);
    fake.reply(500, "/apprise/notify/");
    expect(await run("2026-11-23T07:00:00Z")).toBe("failed");
    await expect.poll(() => sent("/hc/fail").length).toBe(1);
    expect(await run("2026-11-23T07:10:00Z")).toBe("done_today");
    expect(await run("2026-11-23T07:15:00Z")).toBe("failed");
    expect(sent("/hc/fail")).toHaveLength(1);
    fake.answer((r) => (r.body.includes("gotifys://") ? 200 : undefined));
    expect(await run("2026-11-23T07:30:00Z")).toBe("sent");
    expect((await t.db.select().from(notifyLog))[0]).toMatchObject({ state: "sent", attempts: 3 });
  });

  it("a slow fail link doesn't hold up the digest", async () => {
    await ok("PUT", "/api/notify/heartbeat", { enabled: true, timeout_s: 5, retries: 0 });
    await lateTopUp(new Date("2026-11-23T07:00:00Z"), 1);
    fake.reply(500, "/apprise/notify/");
    fake.slow("/hc/fail", 1500);
    try {
      const started = Date.now();
      expect(await run("2026-11-23T07:00:00Z")).toBe("failed");
      expect(Date.now() - started).toBeLessThan(1000);
      await expect.poll(() => sent("/hc/fail").length, { timeout: 3000 }).toBe(1);
    } finally {
      fake.slow("/hc/fail", 0);
    }
  });

  it("two ticks at once send once", async () => {
    await lateTopUp(new Date("2026-11-23T07:00:00Z"), 1);
    const results = await Promise.all([run("2026-11-23T07:00:00Z"), run("2026-11-23T07:00:00Z")]);
    expect(results.sort()).toEqual(["done_today", "sent"]);
    expect(gotify()).toHaveLength(1);
  });

  it("digest off sends nothing", async () => {
    await ok("PATCH", "/api/settings", { digest_time: null });
    await lateTopUp(new Date("2026-11-23T07:00:00Z"), 1);
    expect(await run("2026-11-23T07:00:00Z")).toBe("off");
  });

  it("the scheduler pings the heartbeat on its first tick", async () => {
    const log = { info() {}, warn() {}, error() {} } as never;
    const stop = startScheduler({ db: t.db, config: t.app.config, log, lock: t.app.backupLock }, 60_000);
    try {
      await expect.poll(() => sent("/hc").length).toBe(1);
    } finally {
      await stop();
    }
  });

  it("stopping the scheduler waits for a digest in flight", async () => {
    await lateTopUp(new Date("2026-11-23T07:00:00Z"), 1);
    const log = { info() {}, warn() {}, error() {} } as never;
    fake.slow("/apprise/notify/", 400);
    try {
      const stop = startScheduler(
        { db: t.db, config: t.app.config, log, lock: t.app.backupLock },
        60_000,
        () => new Date("2026-11-23T07:00:00Z"),
      );
      await expect.poll(() => sent("/apprise/notify/").length).toBeGreaterThan(0);
      await stop();
      expect((await t.db.select().from(notifyLog))[0]).toMatchObject({ state: "sent" });
    } finally {
      fake.slow("/apprise/notify/", 0);
    }
  });
});
