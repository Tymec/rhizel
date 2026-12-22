import { DEFAULT_TOPICS } from "@rhizel/shared";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { alert, notifyLog, reservoir, task } from "../src/db/schema.js";
import { notifyAlert, notifySensorTask, sweepNotifications } from "../src/notify/alerts.js";
import { runDigest } from "../src/notify/digest.js";
import type { AlertRow } from "../src/rules/alerts.js";
import { careApi } from "./careHelpers.js";
import { type Fake, startFake } from "./fakeHttp.js";
import { makeTestApp, type TestApp } from "./helpers.js";
import { nodeId, seedMeta, unitMeta } from "./nodeHelpers.js";

let t: TestApp;
let fake: Fake;
const h = careApi(() => t);
beforeAll(async () => {
  fake = await startFake();
});
afterAll(async () => {
  await fake?.close();
  await t?.close();
});
let sysId: string;
beforeEach(async () => {
  await t?.close();
  t = await makeTestApp({ nodes: true });
  t.app.config.appriseUrl = `${fake.url}/apprise`;
  fake.requests.length = 0;
  fake.reply(200);
  fake.answer(null);
  await h.ok("PATCH", "/api/settings", {
    timezone: "Europe/Warsaw",
    quiet_hours: { from: "22:00", to: "07:00" },
    digest_time: "08:00",
  });
  sysId = (await h.tote(await h.room(), { name: "Pepper bucket" })).id;
});

/** Warsaw is UTC+1 in winter. */
const local = (hhmm: string, day = "2026-11-28") => {
  const [hh, mm] = hhmm.split(":").map(Number);
  return new Date(Date.UTC(2026, Number(day.slice(5, 7)) - 1, Number(day.slice(8)), hh! - 1, mm!));
};
const target = (name: string, topics: string[]) =>
  h.ok("POST", "/api/notify/targets", { name, url: `ntfy://${name}`, topics, enabled: true }, 201);
const calls = () =>
  fake.requests
    .filter((r) => r.path === "/apprise/notify/")
    .map((r) => JSON.parse(r.body) as { urls: string; title: string; body: string });

async function mkAlert(o: Partial<typeof alert.$inferInsert> = {}): Promise<AlertRow> {
  const [row] = await t.db
    .insert(alert)
    .values({
      scopeType: "system",
      scopeId: sysId,
      kind: "out_of_range",
      metric: "water_c",
      severity: "critical",
      value: 26.4,
      limit: 26,
      openedAt: local("23:00"),
      ...o,
    })
    .returning();
  return row!;
}
const reload = async (id: string) => (await t.db.select().from(alert).where(eq(alert.id, id)))[0]!;

describe("urgent", () => {
  it("ignores quiet hours and repeats every 30 minutes until acknowledged", async () => {
    await target("phone", ["urgent"]);
    const a = await mkAlert();
    await notifyAlert(t.db, t.app.config, a, "opened", local("23:00"));
    expect(calls()).toHaveLength(1);
    expect(calls()[0]!.body).toContain("Pepper bucket: water is 26.4 °C (limit 26)");
    await sweepNotifications(t.db, t.app.config, local("23:20"));
    expect(calls()).toHaveLength(1);
    await sweepNotifications(t.db, t.app.config, local("23:30"));
    expect(calls()).toHaveLength(2);
    await t.db
      .update(alert)
      .set({ ackedAt: local("23:35") })
      .where(eq(alert.id, a.id));
    await sweepNotifications(t.db, t.app.config, local("23:00", "2026-11-29"));
    expect(calls()).toHaveLength(2);
  });

  it("says when it's back to normal; a warning doesn't", async () => {
    await target("phone", ["urgent", "warnings"]);
    const u = await mkAlert();
    await notifyAlert(t.db, t.app.config, u, "opened", local("12:00"));
    const closed = { ...(await reload(u.id)), closedAt: local("12:30"), value: 24.8 };
    await notifyAlert(t.db, t.app.config, closed, "closed", local("12:30"));
    expect(calls().at(-1)!.body).toContain("Pepper bucket: water back to 24.8 °C");
    const w = await mkAlert({ severity: "warning", metric: "air_c", value: 31, limit: 30 });
    await notifyAlert(t.db, t.app.config, w, "opened", local("12:00"));
    const before = calls().length;
    await notifyAlert(
      t.db,
      t.app.config,
      { ...(await reload(w.id)), closedAt: local("12:40") },
      "closed",
      local("12:40"),
    );
    expect(calls()).toHaveLength(before);
  });
});

describe("a level sensor in fault", () => {
  const fault = () =>
    mkAlert({
      kind: "level_fault",
      scopeType: "node",
      scopeId: "rz-unit-1",
      metric: "level_low",
      severity: "warning",
      value: null,
      limit: null,
    });

  it("is node health: held by quiet hours, then sent once if it is still open", async () => {
    await target("phone", ["node_health"]);
    await target("other", ["urgent", "warnings"]);
    await notifyAlert(t.db, t.app.config, await fault(), "opened", local("23:00"));
    await sweepNotifications(t.db, t.app.config, local("06:59", "2026-11-29"));
    expect(calls()).toHaveLength(0);
    await sweepNotifications(t.db, t.app.config, local("07:00", "2026-11-29"));
    await sweepNotifications(t.db, t.app.config, local("08:30", "2026-11-29"));
    expect(calls().map((c) => c.body)).toEqual([expect.stringContaining("water level sensor has a fault")]);
  });

  it("doesn't quiet an open low-water alert", async () => {
    await target("phone", ["urgent", "node_health"]);
    const low = await mkAlert({ kind: "level_low", metric: null, value: 0, limit: null });
    await notifyAlert(t.db, t.app.config, low, "opened", local("12:00"));
    await notifyAlert(t.db, t.app.config, await fault(), "opened", local("12:05"));
    expect(calls()).toHaveLength(2);
    await sweepNotifications(t.db, t.app.config, local("12:30"));
    expect(calls()).toHaveLength(3);
    expect(calls().at(-1)!.body).toContain("water level is low");
  });
});

describe("low water", () => {
  const level = (kind: "level_low" | "level_critical", o: Partial<typeof alert.$inferInsert> = {}) =>
    mkAlert({ kind, metric: null, value: 0, limit: null, ...o });
  const bodies = () => calls().map((c) => c.body);
  const close = async (a: AlertRow, when: Date) => {
    await t.db.update(alert).set({ closedAt: when }).where(eq(alert.id, a.id));
    await notifyAlert(t.db, t.app.config, await reload(a.id), "closed", when);
  };
  beforeEach(() => target("phone", ["urgent"]));

  it("ignores quiet hours, repeats every 30 minutes, says when it's back", async () => {
    const a = await level("level_low");
    await notifyAlert(t.db, t.app.config, a, "opened", local("23:00"));
    expect(bodies()).toEqual([expect.stringContaining("Pepper bucket: water level is low")]);
    await sweepNotifications(t.db, t.app.config, local("23:29"));
    expect(calls()).toHaveLength(1);
    await sweepNotifications(t.db, t.app.config, local("23:30"));
    expect(calls()).toHaveLength(2);
    await close(a, local("23:40"));
    expect(bodies().at(-1)).toContain("water level back to normal");
  });

  it("the critical level speaks alone while it is open, then the low one goes on", async () => {
    const low = await level("level_low");
    await notifyAlert(t.db, t.app.config, low, "opened", local("12:00"));
    const crit = await level("level_critical");
    await notifyAlert(t.db, t.app.config, crit, "opened", local("12:10"));
    expect(calls()).toHaveLength(2);
    await sweepNotifications(t.db, t.app.config, local("12:40"));
    expect(calls()).toHaveLength(3);
    expect(bodies()[2]).toContain("critical");
    // Above the critical mark, still under the low one: not "back to normal" yet.
    await close(crit, local("12:45"));
    expect(calls()).toHaveLength(3);
    // It gets a few minutes: someone is probably pouring water in.
    await sweepNotifications(t.db, t.app.config, local("12:49"));
    expect(calls()).toHaveLength(3);
    await sweepNotifications(t.db, t.app.config, local("12:50"));
    expect(bodies()[3]).toContain("water level is low");
    await close(low, local("12:55"));
    expect(bodies()[4]).toContain("water level back to normal");
    expect(calls()).toHaveLength(5);
  });

  it("opened under an open critical one, it is quiet until that closes", async () => {
    // One mark on the reservoir, the other on its system: still the same water.
    const [r] = await t.db.select().from(reservoir).where(eq(reservoir.systemId, sysId));
    const crit = await level("level_critical", { scopeType: "reservoir", scopeId: r!.id });
    await notifyAlert(t.db, t.app.config, crit, "opened", local("12:00"));
    const low = await level("level_low");
    await notifyAlert(t.db, t.app.config, low, "opened", local("12:10"));
    await sweepNotifications(t.db, t.app.config, local("12:11"));
    expect(calls()).toHaveLength(1);
    await close(crit, local("12:12"));
    // Refilled past both marks at once: one "back to normal", from the last to close.
    await close(low, local("12:12"));
    expect(calls()).toHaveLength(2);
    expect(bodies()[1]).toContain("water level back to normal");
  });

  it("an acknowledged critical one whose sensor is in fault doesn't quiet it", async () => {
    const nid = nodeId("unit", 0xe30000);
    await seedMeta(t, unitMeta(nid));
    await h.ok("POST", `/api/nodes/${nid}/attach`, { system_id: sysId });
    const [r] = await t.db.select().from(reservoir).where(eq(reservoir.systemId, sysId));
    const water = { scopeType: "reservoir", scopeId: r!.id };
    await level("level_critical", { ...water, ackedAt: local("12:01"), notifiedAt: local("12:00") });
    const low = await level("level_low", water);
    await notifyAlert(t.db, t.app.config, low, "opened", local("12:10"));
    expect(calls()).toHaveLength(0);
    const fault = { scopeType: "node", scopeId: nid, kind: "level_fault", severity: "warning" } as const;
    await mkAlert({ ...fault, metric: "level_low", value: null, limit: null });
    await sweepNotifications(t.db, t.app.config, local("12:11"));
    expect(calls()).toHaveLength(0);
    await mkAlert({ ...fault, metric: "level_critical", value: null, limit: null });
    await sweepNotifications(t.db, t.app.config, local("12:12"));
    expect(bodies()).toEqual([expect.stringContaining("water level is low")]);
  });

  it("a critical level somewhere else doesn't quiet it", async () => {
    const other = await h.tote(await h.room(), { name: "Other bucket" });
    await level("level_critical", { scopeId: other.id });
    await notifyAlert(t.db, t.app.config, await level("level_low"), "opened", local("12:00"));
    expect(calls()).toHaveLength(1);
  });
});

describe("a send that failed", () => {
  it("an Urgent one whose first send never finished goes out in 5 minutes, then repeats as usual", async () => {
    await target("phone", ["urgent"]);
    const a = await mkAlert({ openedAt: local("23:00") });
    await sweepNotifications(t.db, t.app.config, local("23:04"));
    expect(calls()).toHaveLength(0);
    await sweepNotifications(t.db, t.app.config, local("23:05"));
    expect(calls()).toHaveLength(1);
    expect((await reload(a.id)).urgentSent).toBe(true);
    await sweepNotifications(t.db, t.app.config, local("23:34"));
    expect(calls()).toHaveLength(1);
    await sweepNotifications(t.db, t.app.config, local("23:35"));
    expect(calls()).toHaveLength(2);
  });

  it("is tried again in 5 minutes, Urgent ones through their repeat", async () => {
    await target("phone", ["urgent", "warnings"]);
    fake.reply(500);
    const u = await mkAlert();
    const w = await mkAlert({ severity: "warning", metric: "air_c", value: 31, limit: 30 });
    await notifyAlert(t.db, t.app.config, u, "opened", local("12:00"));
    await notifyAlert(t.db, t.app.config, w, "opened", local("12:00"));
    expect((await reload(u.id)).urgentSent).toBe(false);
    const tried = calls().length;
    await sweepNotifications(t.db, t.app.config, local("12:03"));
    expect(calls()).toHaveLength(tried);
    fake.reply(200);
    await sweepNotifications(t.db, t.app.config, local("12:05"));
    expect(calls().map((c) => c.title).length).toBe(tried + 2);
    expect((await reload(u.id)).urgentSent).toBe(true);
    expect((await reload(w.id)).heldAt).toBeNull();
    await sweepNotifications(t.db, t.app.config, local("12:10"));
    expect(calls()).toHaveLength(tried + 2);
  });

  it("a warning stops being tried after an hour", async () => {
    await target("phone", ["warnings"]);
    fake.reply(500);
    const w = await mkAlert({ severity: "warning", metric: "air_c", value: 31, limit: 30, openedAt: local("12:00") });
    await notifyAlert(t.db, t.app.config, w, "opened", local("12:00"));
    for (let m = 5; m <= 60; m += 5) {
      expect((await reload(w.id)).heldAt).not.toBeNull();
      await sweepNotifications(t.db, t.app.config, new Date(local("12:00").getTime() + m * 60_000));
    }
    expect((await reload(w.id)).heldAt).toBeNull();
    const n = calls().length;
    await sweepNotifications(t.db, t.app.config, local("13:10"));
    expect(calls()).toHaveLength(n);
  });

  it("a warning held in the night is tried again in the morning too", async () => {
    await target("phone", ["warnings"]);
    const w = await mkAlert({ severity: "warning", metric: "air_c", value: 31, limit: 30, openedAt: local("23:00") });
    await notifyAlert(t.db, t.app.config, w, "opened", local("23:00"));
    fake.reply(500);
    await sweepNotifications(t.db, t.app.config, local("07:00", "2026-11-29"));
    expect((await reload(w.id)).heldAt).not.toBeNull();
    fake.reply(200);
    const n = calls().length;
    await sweepNotifications(t.db, t.app.config, local("07:05", "2026-11-29"));
    expect(calls()).toHaveLength(n + 1);
    expect((await reload(w.id)).heldAt).toBeNull();
  });
});

describe("warnings and node health", () => {
  it("wait for quiet hours to end, then go once", async () => {
    await target("phone", ["warnings"]);
    const a = await mkAlert({ severity: "warning", value: 24.6, limit: 24 });
    await notifyAlert(t.db, t.app.config, a, "opened", local("23:00"));
    expect(calls()).toHaveLength(0);
    expect((await reload(a.id)).heldAt).not.toBeNull();
    await sweepNotifications(t.db, t.app.config, local("06:59", "2026-11-29"));
    expect(calls()).toHaveLength(0);
    await sweepNotifications(t.db, t.app.config, local("07:00", "2026-11-29"));
    expect(calls()).toHaveLength(1);
    await sweepNotifications(t.db, t.app.config, local("07:01", "2026-11-29"));
    expect(calls()).toHaveLength(1);
  });

  it("a held one that closed in the night sends nothing", async () => {
    await target("phone", ["warnings", "node_health"]);
    const a = await mkAlert({ severity: "warning", metric: "water_c" });
    const b = await mkAlert({ severity: "warning", metric: "air_c" });
    const c = await mkAlert({
      scopeType: "node",
      scopeId: "rz-unit-1",
      kind: "node_offline",
      metric: null,
      severity: "warning",
    });
    for (const x of [a, b, c]) await notifyAlert(t.db, t.app.config, x, "opened", local("23:00"));
    await t.db
      .update(alert)
      .set({ closedAt: local("03:00", "2026-11-29") })
      .where(eq(alert.id, b.id));
    await sweepNotifications(t.db, t.app.config, local("07:00", "2026-11-29"));
    expect(calls()).toHaveLength(2);
  });
});

describe("who gets what", () => {
  it("by category; everything includes sensor tasks, the defaults don't", async () => {
    await target("digest-only", ["digest"]);
    await target("everything", ["*"]);
    await target("defaults", DEFAULT_TOPICS);
    const a = await mkAlert();
    await notifyAlert(t.db, t.app.config, a, "opened", local("12:00"));
    expect(
      calls()
        .map((c) => c.urls)
        .sort(),
    ).toEqual(["ntfy://defaults", "ntfy://everything"]);
    fake.requests.length = 0;
    const [row] = await t.db
      .insert(task)
      .values({
        scopeType: "system",
        scopeId: sysId,
        kind: "ph_adjust",
        due: "2026-11-28",
        source: "reading",
        metric: "ph",
        text: "pH 6.6 · target 5.8–6.3",
      })
      .returning();
    await notifySensorTask(t.db, t.app.config, row!.id, local("12:00"));
    expect(calls().map((c) => c.urls)).toEqual(["ntfy://everything"]);
    expect(calls()[0]!.body).toContain("Pepper bucket: Adjust pH · pH 6.6 · target 5.8–6.3");
  });

  it("a sensor task made in quiet hours waits for the morning", async () => {
    await target("all", ["*"]);
    const [row] = await t.db
      .insert(task)
      .values({
        scopeType: "system",
        scopeId: sysId,
        kind: "top_up",
        due: "2026-11-28",
        source: "reading",
        metric: "level_pot",
        text: "Level is low · about 2 L",
      })
      .returning();
    await notifySensorTask(t.db, t.app.config, row!.id, local("23:00"));
    expect(calls()).toHaveLength(0);
    await sweepNotifications(t.db, t.app.config, local("07:00", "2026-11-29"));
    expect(calls()).toHaveLength(1);
    await sweepNotifications(t.db, t.app.config, local("07:05", "2026-11-29"));
    expect(calls()).toHaveLength(1);
  });

  it("the top-up a low level opened sends nothing itself: its alert does", async () => {
    await target("all", ["*"]);
    const [row] = await t.db
      .insert(task)
      .values({
        scopeType: "system",
        scopeId: sysId,
        kind: "top_up",
        due: "2026-11-28",
        source: "reading",
        metric: "level",
        text: "Level is low · about 2 L",
      })
      .returning();
    await notifySensorTask(t.db, t.app.config, row!.id, local("12:00"));
    // Held in the night before an upgrade: dropped too.
    await t.db
      .update(notifyLog)
      .set({ state: "held", updatedAt: local("06:00") })
      .where(eq(notifyLog.key, `sensor-task:${row!.id}`));
    await sweepNotifications(t.db, t.app.config, local("12:01"));
    expect(calls()).toHaveLength(0);
  });

  it("that top-up still goes to a service with sensor tasks but not Urgent, at night in the morning", async () => {
    await target("both", ["urgent", "sensor_tasks"]);
    await target("tasks-only", ["sensor_tasks"]);
    const values = {
      scopeType: "system",
      scopeId: sysId,
      kind: "top_up",
      due: "2026-11-28",
      source: "reading",
      metric: "level",
      text: "Level is low · about 2 L",
    } as const;
    const [day] = await t.db.insert(task).values(values).returning();
    await notifySensorTask(t.db, t.app.config, day!.id, local("12:00"));
    expect(calls().map((c) => c.urls)).toEqual(["ntfy://tasks-only"]);
    await t.db.update(task).set({ state: "done" }).where(eq(task.id, day!.id));
    const [night] = await t.db.insert(task).values(values).returning();
    await notifySensorTask(t.db, t.app.config, night!.id, local("23:00"));
    expect(calls()).toHaveLength(1);
    await sweepNotifications(t.db, t.app.config, local("07:00", "2026-11-29"));
    expect(calls().map((c) => c.urls)).toEqual(["ntfy://tasks-only", "ntfy://tasks-only"]);
  });

  it("a sensor task due in a few days says nothing until its day, then goes once", async () => {
    await target("all", ["*"]);
    const [row] = await t.db
      .insert(task)
      .values({
        scopeType: "system",
        scopeId: sysId,
        kind: "top_up",
        due: "2026-11-30",
        source: "reading",
        metric: "level_ok",
        text: "At MIN since 2026-11-28",
        createdAt: local("12:00"),
      })
      .returning();
    await notifySensorTask(t.db, t.app.config, row!.id, local("12:00"));
    await sweepNotifications(t.db, t.app.config, local("12:01"));
    await sweepNotifications(t.db, t.app.config, local("12:00", "2026-11-29"));
    expect(calls()).toHaveLength(0);
    await sweepNotifications(t.db, t.app.config, local("05:00", "2026-11-30"));
    expect(calls()).toHaveLength(0);
    await sweepNotifications(t.db, t.app.config, local("07:00", "2026-11-30"));
    expect(calls()).toHaveLength(1);
    expect(calls()[0]!.body).toContain("At MIN since 2026-11-28");
    await sweepNotifications(t.db, t.app.config, local("07:01", "2026-11-30"));
    expect(calls()).toHaveLength(1);
  });

  it("a sensor task whose due day passed all in quiet hours goes once when they next end", async () => {
    await target("all", ["*"]);
    await t.db.insert(task).values({
      scopeType: "system",
      scopeId: sysId,
      kind: "top_up",
      due: "2026-11-30",
      source: "reading",
      metric: "level_ok",
      text: "At MIN since 2026-11-28",
      createdAt: local("12:00"),
    });
    // The due day's only sweeps fall in quiet hours.
    await sweepNotifications(t.db, t.app.config, local("05:00", "2026-11-30"));
    await sweepNotifications(t.db, t.app.config, local("23:00", "2026-11-30"));
    await sweepNotifications(t.db, t.app.config, local("06:59", "2026-12-01"));
    expect(calls()).toHaveLength(0);
    await sweepNotifications(t.db, t.app.config, local("07:00", "2026-12-01"));
    expect(calls()).toHaveLength(1);
    expect(calls()[0]!.body).toContain("At MIN since 2026-11-28");
    await sweepNotifications(t.db, t.app.config, local("07:01", "2026-12-01"));
    await sweepNotifications(t.db, t.app.config, local("07:00", "2026-12-02"));
    expect(calls()).toHaveLength(1);
  });

  it("a sensor task whose day is long past stays quiet", async () => {
    await target("all", ["*"]);
    await t.db.insert(task).values({
      scopeType: "system",
      scopeId: sysId,
      kind: "top_up",
      due: "2026-11-30",
      source: "reading",
      metric: "level_ok",
      text: "At MIN since 2026-11-28",
      createdAt: local("12:00"),
    });
    // Nothing ran on its day or the day after (the server was off): a days-old reminder isn't sent.
    await sweepNotifications(t.db, t.app.config, local("12:00", "2026-12-02"));
    expect(calls()).toHaveLength(0);
  });

  it("test systems stay quiet unless the developer setting says otherwise", async () => {
    await target("phone", ["*"]);
    const a = await mkAlert({ test: true });
    await notifyAlert(t.db, t.app.config, a, "opened", local("12:00"));
    expect(calls()).toHaveLength(0);
    await h.ok("PATCH", "/api/settings", { notify_test_systems: true });
    await notifyAlert(t.db, t.app.config, a, "raised", local("12:05"));
    expect(calls()).toHaveLength(1);
  });

  it("a test per category goes whatever the service receives", async () => {
    const svc = await target("phone", ["digest"]);
    await h.ok("POST", `/api/notify/targets/${svc.id}/test`, { topic: "urgent" }, 204);
    expect(calls()[0]!.title).toBe("Test: Urgent");
    await h.ok("POST", `/api/notify/targets/${svc.id}/test`, undefined, 204);
    expect(calls()[1]!.title).toBe("Test from Rhizel");
  });
});

describe("digest", () => {
  it("is sent for open alerts alone, and lists them first", async () => {
    await target("phone", ["digest"]);
    await mkAlert({ openedAt: local("06:00") });
    expect(await runDigest(t.db, t.app.config, local("08:00"))).toBe("sent");
    const body = calls()[0]!.body;
    expect(body.split("\n")[0]).toBe("Urgent · water is 26.4 °C (limit 26) · Pepper bucket");
  });

  it("leaves acknowledged and test alerts out", async () => {
    await target("phone", ["digest"]);
    await mkAlert({ ackedAt: local("06:30") });
    await mkAlert({ metric: "air_c", test: true });
    await t.db.execute(sql`UPDATE care_rule SET anchor_at = now() + interval '30 days'`);
    expect(await runDigest(t.db, t.app.config, local("08:00"))).toBe("empty");
  });
});

describe("review follow-ups", () => {
  it("a held alert someone said Got it to in the night isn't sent in the morning", async () => {
    await target("phone", ["warnings"]);
    const a = await mkAlert({ severity: "warning", value: 24.6, limit: 24 });
    await notifyAlert(t.db, t.app.config, a, "opened", local("23:00"));
    await t.db
      .update(alert)
      .set({ ackedAt: local("23:30") })
      .where(eq(alert.id, a.id));
    await sweepNotifications(t.db, t.app.config, local("07:00", "2026-11-29"));
    expect(calls()).toHaveLength(0);
  });

  it("an Urgent that came down to a warning still says when it's back to normal", async () => {
    await target("phone", ["urgent"]);
    const a = await mkAlert();
    await notifyAlert(t.db, t.app.config, a, "opened", local("12:00"));
    await t.db.update(alert).set({ severity: "warning", value: 25 }).where(eq(alert.id, a.id));
    await notifyAlert(t.db, t.app.config, await reload(a.id), "lowered", local("12:10"));
    const closed = { ...(await reload(a.id)), closedAt: local("12:30"), value: 23.2 };
    await notifyAlert(t.db, t.app.config, closed, "closed", local("12:30"));
    expect(calls().at(-1)!.body).toContain("water back to 23.2 °C");
  });
});
