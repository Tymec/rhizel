import { and, eq, ne } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { careRule, notifyLog, setting } from "../src/db/schema.js";
import { NO_STATUS } from "../src/notify/channels.js";
import { runDigest } from "../src/notify/digest.js";
import { startScheduler } from "../src/notify/scheduler.js";
import { careApi } from "./careHelpers.js";
import { type Fake, startFake } from "./fakeHttp.js";
import { makeTestApp, type TestApp } from "./helpers.js";

let t: TestApp;
let fake: Fake;
const { ok, room, tote } = careApi(() => t);
beforeAll(async () => {
  fake = await startFake();
});
afterAll(async () => {
  await fake?.close();
});
// A fresh database per test: task counts in the digest stay exact.
beforeEach(async () => {
  await t?.close();
  t = await makeTestApp();
  fake.requests.length = 0;
  fake.reply(204);
  await ok("PATCH", "/api/settings", { timezone: "Europe/Warsaw" });
  await ok("PUT", "/api/notify/gotify", { enabled: true, url: `${fake.url}/gotify`, token: "tok" });
  // Discord only takes https through the API; the local fake is http, so its row goes in directly.
  await t.db.insert(setting).values({ key: "channel.discord", value: { enabled: true, webhook_url: `${fake.url}/discord`, status: NO_STATUS } });
  await ok("PUT", "/api/notify/healthchecks", { enabled: true, ping_url: `${fake.url}/hc` });
});
afterAll(() => t?.close());

const DAY = 86_400_000;
/** A system whose top_up is `late` days late at `now`. */
async function lateTopUp(now: Date, late: number) {
  const sys = await tote(await room());
  await t.db.update(careRule).set({ everyDays: 3, anchorAt: new Date(now.getTime() - (3 + late) * DAY) }).where(and(eq(careRule.scopeId, sys.id), eq(careRule.kind, "top_up")));
  // keep the system's other rules out of today's digest
  await t.db.update(careRule).set({ anchorAt: new Date(now.getTime() + 30 * DAY) }).where(and(eq(careRule.scopeId, sys.id), ne(careRule.kind, "top_up")));
  return sys;
}
const run = (iso: string) => runDigest(t.db, t.app.config, new Date(iso));
const sent = (path: string) => fake.requests.filter((r) => r.path === path);
const gotify = () => sent("/gotify/message").map((r) => JSON.parse(r.body));

describe("daily digest", () => {
  it("nothing before the digest time", async () => {
    await lateTopUp(new Date("2026-11-23T07:00:00Z"), 1);
    expect(await run("2026-11-23T06:59:00Z")).toBe("not_yet"); // 07:59 Warsaw
    expect(fake.requests).toEqual([]);
  });

  it("digest is sent once a day", async () => {
    await lateTopUp(new Date("2026-11-23T07:00:00Z"), 1);
    expect(await run("2026-11-23T07:00:00Z")).toBe("sent");
    expect(gotify()[0]).toMatchObject({ title: "1 to do today", message: "Top up · Tote · 1 d late", priority: 5 });
    expect(sent("/discord")).toHaveLength(1);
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

  it("quiet hours move it", async () => {
    await ok("PATCH", "/api/settings", { digest_time: "06:00" });
    await lateTopUp(new Date("2026-11-23T06:00:00Z"), 1);
    expect(await run("2026-11-23T05:30:00Z")).toBe("not_yet"); // 06:30 Warsaw, quiet until 07:00
    expect(await run("2026-11-23T06:00:00Z")).toBe("sent");
  });

  it("an empty day sends nothing", async () => {
    expect(await run("2026-11-23T07:00:00Z")).toBe("empty");
    expect(fake.requests.filter((r) => r.path !== "/hc")).toEqual([]);
    expect(await run("2026-11-23T08:00:00Z")).toBe("done_today");
  });

  it("long overdue raises the priority", async () => {
    await lateTopUp(new Date("2026-11-23T07:00:00Z"), 4);
    expect(await run("2026-11-23T07:00:00Z")).toBe("sent");
    expect(gotify()[0]).toMatchObject({ title: "1 to do today · 1 late", priority: 8 });
  });

  it("one channel failing doesn't stop the others", async () => {
    await lateTopUp(new Date("2026-11-23T07:00:00Z"), 1);
    fake.reply(500, "/gotify/message");
    expect(await run("2026-11-23T07:00:00Z")).toBe("sent");
    expect(sent("/discord")).toHaveLength(1);
    expect((await ok("GET", "/api/notify")).gotify.status.error).toBe("Gotify answered 500");
    expect(sent("/hc/fail")).toEqual([]);
  });

  it("all channels failing retries and reports", async () => {
    await lateTopUp(new Date("2026-11-23T07:00:00Z"), 1);
    fake.reply(500, "/gotify/message");
    fake.reply(500, "/discord");
    expect(await run("2026-11-23T07:00:00Z")).toBe("failed");
    expect(sent("/hc/fail")).toHaveLength(1);
    expect(await run("2026-11-23T07:10:00Z")).toBe("done_today");
    expect(await run("2026-11-23T07:15:00Z")).toBe("failed");
    expect(sent("/hc/fail")).toHaveLength(1);
    fake.reply(204, "/gotify/message");
    expect(await run("2026-11-23T07:30:00Z")).toBe("sent");
    expect((await t.db.select().from(notifyLog))[0]).toMatchObject({ state: "sent", attempts: 3 });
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

  it("the scheduler pings healthchecks on its first tick", async () => {
    const log = { info() {}, warn() {}, error() {} } as never;
    const stop = startScheduler({ db: t.db, config: t.app.config, log }, 60_000);
    try {
      await expect.poll(() => sent("/hc").length).toBe(1);
    } finally {
      stop();
    }
  });
});
