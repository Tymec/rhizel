import { randomUUID } from "node:crypto";
import { addDays, isAway, type TaskView, todayIn } from "@rhizel/shared";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { activity, alert, careRule, maintenance, notifyLog, setting, task } from "../src/db/schema.js";
import { notifyAlert, notifySensorTask, sweepNotifications } from "../src/notify/alerts.js";
import { runDigest } from "../src/notify/digest.js";
import { careApi } from "./careHelpers.js";
import { type Fake, startFake } from "./fakeHttp.js";
import { makeTestApp, type TestApp } from "./helpers.js";
import { makeKey, mcpClient } from "./mcpClient.js";

let t: TestApp;
let fake: Fake;
const h = careApi(() => t);
let sysId: string;

beforeAll(async () => {
  fake = await startFake();
});
afterAll(async () => {
  await t?.close();
  await fake?.close();
});
beforeEach(async () => {
  await t?.close();
  t = await makeTestApp({ species: true });
  t.app.config.appriseUrl = `${fake.url}/apprise`;
  fake.requests.length = 0;
  fake.reply(200);
  fake.answer(null);
  await h.ok("PATCH", "/api/settings", { timezone: "Europe/Warsaw" });
  await h.ok("POST", "/api/notify/targets", { name: "Phone", url: "ntfy://phone", topics: ["*"], enabled: true }, 201);
  sysId = (await h.growing.tote(await h.room(), { name: "Pepper bucket" })).id;
  await t.db.delete(careRule).where(eq(careRule.scopeId, sysId));
});

const DAY = 86_400_000;
const today = () => todayIn("Europe/Warsaw", new Date());
const calls = () =>
  fake.requests.filter((r) => r.path === "/apprise/notify/").map((r) => JSON.parse(r.body) as { body: string });
const tasks = async () => (await h.ok("GET", "/api/tasks?days=0")) as TaskView[];

/** A reminder on the bucket that is `late` days late at `now`. */
async function lateRule(kind: string, late: number, now = new Date()) {
  const [row] = await t.db
    .insert(careRule)
    .values({
      scopeType: "system",
      scopeId: sysId,
      kind,
      everyDays: 2,
      source: "user",
      anchorAt: new Date(now.getTime() - (2 + late) * DAY),
    })
    .returning();
  return { ...row!, taskId: `rule:${row!.id}` };
}
async function oneOff(o: { kind?: string; due?: string; source?: "one_off" | "reading" } = {}) {
  const [row] = await t.db
    .insert(task)
    .values({
      scopeType: "system",
      scopeId: sysId,
      kind: o.kind ?? "clean",
      due: o.due ?? addDays(today(), -3),
      source: o.source ?? "one_off",
    })
    .returning();
  return row!;
}
const ruleNow = async (id: string) => (await t.db.select().from(careRule).where(eq(careRule.id, id)))[0]!;
const skips = async () => t.db.select().from(activity).where(eq(activity.action, "task.skip"));
/** The away row written directly, for tests with fixed dates. */
async function awayBetween(from: string, until: string) {
  await t.db.insert(setting).values({ key: "away", value: { from, until } });
}

describe("away dates", () => {
  it("is on through the last day, also over the spring DST change", () => {
    const away = { from: "2027-03-20", until: "2027-03-28" };
    const on = (iso: string) => isAway(away, todayIn("Europe/Warsaw", new Date(iso)));
    expect(on("2027-03-28T21:59:00Z")).toBe(true); // 23:59 summer time
    expect(on("2027-03-28T22:00:00Z")).toBe(false);
    // Autumn: the clock went back, the day still ends at local midnight.
    const autumn = { from: "2026-10-20", until: "2026-10-25" };
    expect(isAway(autumn, todayIn("Europe/Warsaw", new Date("2026-10-25T22:59:00Z")))).toBe(true);
    expect(isAway(autumn, todayIn("Europe/Warsaw", new Date("2026-10-25T23:00:00Z")))).toBe(false);
  });

  it("starts today, keeps the start when moved, and can be ended early", async () => {
    const set = await h.ok("PUT", "/api/away", { until: addDays(today(), 5) });
    expect(set.away).toEqual({ from: today(), until: addDays(today(), 5) });
    const moved = await h.ok("PUT", "/api/away", { until: addDays(today(), 9) });
    expect(moved.away).toEqual({ from: today(), until: addDays(today(), 9) });
    const back = await h.ok("DELETE", "/api/away");
    expect(back.away.until).toBe(addDays(today(), -1));
    expect((await h.ok("GET", "/api/settings")).away).toEqual(back.away);
  });

  it("refuses a past day, a day over a year away and a change through PATCH", async () => {
    await h.ok("PUT", "/api/away", { until: addDays(today(), -1) }, 400);
    await h.ok("PUT", "/api/away", { until: addDays(today(), 366) }, 400);
    await h.api("PATCH", "/api/settings", { away: { from: today(), until: addDays(today(), 3) } });
    expect((await h.ok("GET", "/api/settings")).away).toBeNull();
  });

  it("is in the export", async () => {
    await h.ok("PUT", "/api/away", { until: addDays(today(), 2) });
    const rows = (await h.api("GET", "/api/export.json")).json().tables.settings as {
      key: string;
      value: unknown;
    }[];
    expect(rows.find((r) => r.key === "away")?.value).toEqual({ from: today(), until: addDays(today(), 2) });
  });
});

describe("catch up", () => {
  it("skips the ticked tasks and logs no care", async () => {
    const mist = await lateRule("mist", 10);
    const once = await oneOff();
    const top = await lateRule("top_up", 10);
    const res = await h.ok("POST", "/api/tasks/catch-up", { skip: [mist.taskId, once.id, mist.taskId] });
    expect(res.skipped).toEqual([mist.taskId, once.id]);
    expect(res.gone).toEqual([]);
    expect((await tasks()).map((x) => x.id)).toEqual([top.taskId]);
    expect(await skips()).toHaveLength(2);
    expect(await t.db.select().from(maintenance)).toHaveLength(0);
  });

  it("never skips the tray check: the whole request is refused", async () => {
    const mist = await lateRule("mist", 10);
    const tray = await lateRule("check_trays", 10);
    const trayRow = await oneOff({ kind: "check_trays" });
    for (const id of [tray.taskId, trayRow.id]) {
      const res = await h.api("POST", "/api/tasks/catch-up", { skip: [mist.taskId, id] });
      expect(res.statusCode, res.body).toBe(400);
    }
    expect((await ruleNow(mist.id)).anchorAt).toEqual(mist.anchorAt);
    expect((await ruleNow(tray.id)).anchorAt).toEqual(tray.anchorAt);
    expect(await skips()).toHaveLength(0);
    expect((await tasks()).map((x) => x.id)).toContain(tray.taskId);
  });

  it("reports what was done or deleted meanwhile and skips the rest", async () => {
    const mist = await lateRule("mist", 10);
    const done = await lateRule("top_up", 10);
    const once = await oneOff();
    await h.ok("POST", `/api/tasks/${done.taskId}/done`, {}, 201);
    await h.ok("POST", `/api/tasks/${once.id}/skip`, {}, 204);
    const doneAnchor = (await ruleNow(done.id)).anchorAt;
    const missing = randomUUID();
    const res = await h.ok("POST", "/api/tasks/catch-up", { skip: [done.taskId, once.id, missing, mist.taskId] });
    expect(res.skipped).toEqual([mist.taskId]);
    expect(res.gone).toEqual([done.taskId, once.id, missing]);
    expect((await ruleNow(done.id)).anchorAt).toEqual(doneAnchor);
    // A second time changes nothing.
    const again = await h.ok("POST", "/api/tasks/catch-up", { skip: [mist.taskId] });
    expect(again).toMatchObject({ skipped: [], gone: [mist.taskId] });
    expect(await skips()).toHaveLength(2);
  });

  it("sent twice from the offline queue, it skips once and answers the same", async () => {
    const mist = await lateRule("mist", 10);
    const send = () =>
      t.app.inject({
        method: "POST",
        url: "/api/tasks/catch-up",
        headers: { cookie: t.cookie, "idempotency-key": key },
        payload: { skip: [mist.taskId] },
      });
    const key = randomUUID();
    const first = await send();
    expect(first.statusCode, first.body).toBe(200);
    expect((await send()).json()).toEqual(first.json());
    expect(await skips()).toHaveLength(1);
  });

  it("refuses something that is not a task id", async () => {
    const mist = await lateRule("mist", 10);
    await h.ok("POST", "/api/tasks/catch-up", { skip: [mist.taskId, "rule:nope"] }, 400);
    expect(await skips()).toHaveLength(0);
  });

  it("undo puts back what was skipped, unless it changed since", async () => {
    const mist = await lateRule("mist", 10);
    const once = await oneOff();
    const rotate = await lateRule("rotate", 10);
    const res = await h.ok("POST", "/api/tasks/catch-up", { skip: [mist.taskId, once.id, rotate.taskId] });
    await h.ok("POST", `/api/tasks/${rotate.taskId}/snooze`, { days: 3 }, 204);
    const undone = await h.ok("POST", `/api/tasks/catch-up/${res.group_id}/undo`);
    expect(undone.restored).toEqual([mist.taskId, once.id]);
    expect((await ruleNow(mist.id)).anchorAt).toEqual(mist.anchorAt);
    expect((await tasks()).map((x) => x.id).sort()).toEqual([mist.taskId, once.id].sort());
    expect((await h.ok("POST", `/api/tasks/catch-up/${res.group_id}/undo`)).restored).toEqual([]);
    await h.ok("POST", `/api/tasks/catch-up/${randomUUID()}/undo`, undefined, 404);
  });
});

describe("what still arrives while away", () => {
  it("the digest lists only the tray check, through the last day", async () => {
    await awayBetween("2027-03-20", "2027-03-28");
    const morning = new Date("2027-03-28T06:00:00Z"); // 08:00, the day the clocks change
    await lateRule("top_up", 3, morning);
    await lateRule("check_trays", 3, morning);
    expect(await runDigest(t.db, t.app.config, morning)).toBe("sent");
    expect(calls()[0]!.body).toContain("Check the trays are dry");
    expect(calls()[0]!.body).not.toContain("Top up");
    expect(await runDigest(t.db, t.app.config, new Date("2027-03-29T06:00:00Z"))).toBe("sent");
    expect(calls()[1]!.body).toContain("Top up");
  });

  it("the digest carries only the alerts that are still sent", async () => {
    await awayBetween("2027-03-20", "2027-03-28");
    const now = new Date("2027-03-25T07:00:00Z");
    await lateRule("top_up", 3, now);
    const row = { scopeType: "system", scopeId: sysId, kind: "out_of_range", openedAt: now };
    await t.db.insert(alert).values([
      { ...row, metric: "water_c", severity: "critical", value: 27, limit: 26 },
      { ...row, metric: "air_c", severity: "warning", value: 31, limit: 30 },
    ]);
    expect(await runDigest(t.db, t.app.config, now)).toBe("sent");
    expect(calls()[0]!.body).toContain("water is 27 °C");
    expect(calls()[0]!.body).not.toContain("31");
    expect(calls()[0]!.body).not.toContain("Top up");
  });

  it("an alert is sent at once", async () => {
    await h.ok("PUT", "/api/away", { until: addDays(today(), 5) });
    const [a] = await t.db
      .insert(alert)
      .values({
        scopeType: "system",
        scopeId: sysId,
        kind: "out_of_range",
        metric: "water_c",
        severity: "critical",
        value: 27,
        limit: 26,
        openedAt: new Date(),
      })
      .returning();
    await notifyAlert(t.db, t.app.config, a!, "opened", new Date());
    expect(calls()).toHaveLength(1);
  });

  it("a pot's watering waits; so does pH or EC; the tray check and a top-up do not", async () => {
    await h.ok("PATCH", "/api/settings", { quiet_hours: null });
    await h.ok("PUT", "/api/away", { until: addDays(today(), 5) });
    const paused = await oneOff({ kind: "water", due: today(), source: "reading" });
    const tray = await oneOff({ kind: "check_trays", due: today() });
    await notifySensorTask(t.db, t.app.config, paused.id, new Date());
    expect(calls()).toHaveLength(0);
    await notifySensorTask(t.db, t.app.config, tray.id, new Date());
    expect(calls()).toHaveLength(1);
    for (const kind of ["top_up", "ph_adjust", "ec_adjust"]) {
      const problem = await oneOff({ kind, due: today(), source: "reading" });
      await notifySensorTask(t.db, t.app.config, problem.id, new Date());
    }
    expect(calls()).toHaveLength(2);
    // One held in the night before leaving is dropped by the sweep.
    await t.db.insert(notifyLog).values({ key: `sensor-task:${paused.id}`, state: "held", updatedAt: new Date() });
    await sweepNotifications(t.db, t.app.config, new Date());
    expect(calls()).toHaveLength(2);
  });

  describe("alerts", () => {
    const noon = new Date("2027-03-25T11:00:00Z");
    const later = (min: number) => new Date(noon.getTime() + min * 60_000);
    const back = new Date("2027-03-29T10:00:00Z"); // the day after the last day away
    beforeEach(() => awayBetween("2027-03-20", "2027-03-28"));
    async function open(o: Partial<typeof alert.$inferInsert>) {
      const [a] = await t.db
        .insert(alert)
        .values({
          scopeType: "system",
          scopeId: sysId,
          kind: "out_of_range",
          severity: "warning",
          openedAt: noon,
          ...o,
        })
        .returning();
      await notifyAlert(t.db, t.app.config, a!, "opened", noon);
      return a!;
    }
    const change = async (id: string, set: Partial<typeof alert.$inferInsert>) =>
      (await t.db.update(alert).set(set).where(eq(alert.id, id)).returning())[0]!;

    it.each([
      ["low water", { kind: "level_low", severity: "critical" }],
      ["a node offline", { kind: "node_offline", scopeType: "node", scopeId: "rz-unit-1" }],
      ["a sensor gone quiet", { kind: "stale_entity", scopeType: "node", scopeId: "rz-unit-1", metric: "ph" }],
      ["a level sensor fault", { kind: "level_fault", scopeType: "node", scopeId: "rz-unit-1", metric: "level_low" }],
      ["the broker down", { kind: "broker_down", scopeType: "node", scopeId: "broker" }],
      ["a leak probe fault", { kind: "probe_fault", scopeType: "node", scopeId: "rz-unit-1", metric: "leak_1" }],
      ["maintenance about to end", { kind: "maintenance_expiring", scopeType: "node", scopeId: "rz-unit-1" }],
    ])("%s is sent at once", async (_name, o) => {
      await open(o);
      expect(calls()).toHaveLength(1);
    });

    it.each([
      ["water a little warm", { metric: "water_c", value: 24.6, limit: 24 }],
      ["a low battery", { kind: "battery_low", scopeType: "node", scopeId: "rz-unit-1", value: 15 }],
      ["the pen and the node disagreeing", { kind: "pen_mismatch", metric: "ph", value: 6.6, limit: 6.1 }],
      ["a sensor test due", { kind: "sensor_test_due", scopeType: "node", scopeId: "rz-unit-1" }],
    ])("%s waits, then goes once when the grower is back", async (_name, o) => {
      await open(o);
      await sweepNotifications(t.db, t.app.config, later(24 * 60));
      expect(calls()).toHaveLength(0);
      await sweepNotifications(t.db, t.app.config, back);
      await sweepNotifications(t.db, t.app.config, new Date(back.getTime() + 60_000));
      expect(calls()).toHaveLength(1);
    });

    it("after the last day it still waits for quiet hours to end", async () => {
      await h.ok("PATCH", "/api/settings", { quiet_hours: { from: "22:00", to: "07:00" } });
      await open({ metric: "water_c", value: 24.6, limit: 24 });
      await sweepNotifications(t.db, t.app.config, new Date("2027-03-29T00:00:00Z")); // 02:00
      expect(calls()).toHaveLength(0);
      await sweepNotifications(t.db, t.app.config, new Date("2027-03-29T05:00:00Z")); // 07:00
      expect(calls()).toHaveLength(1);
    });

    it("what closed or was seen meanwhile sends nothing", async () => {
      const closed = await open({ metric: "water_c", value: 24.6, limit: 24 });
      const seen = await open({ metric: "air_c", value: 31, limit: 30 });
      await notifyAlert(t.db, t.app.config, await change(closed.id, { closedAt: later(60) }), "closed", later(60));
      await change(seen.id, { ackedAt: later(60) });
      await sweepNotifications(t.db, t.app.config, back);
      expect(calls()).toHaveLength(0);
    });

    it("one raised to critical while it waits is sent at once, and not again as the held one", async () => {
      const a = await open({ metric: "water_c", value: 24.6, limit: 24 });
      const raised = await change(a.id, { severity: "critical", value: 26.5, limit: 26 });
      await notifyAlert(t.db, t.app.config, raised, "raised", later(30));
      expect(calls()).toHaveLength(1);
      await sweepNotifications(t.db, t.app.config, later(40));
      expect(calls()).toHaveLength(1);
    });
  });

  it("a watering that came due while away is not sent once back", async () => {
    await h.ok("PATCH", "/api/settings", { quiet_hours: null });
    await awayBetween(addDays(today(), -5), addDays(today(), -1));
    const missed = await oneOff({ kind: "water", due: addDays(today(), -1), source: "reading" });
    await notifySensorTask(t.db, t.app.config, missed.id, new Date());
    expect(calls()).toHaveLength(0);
    // Only one reading task may be open per place and kind.
    await t.db.delete(task).where(eq(task.id, missed.id));
    const fresh = await oneOff({ kind: "water", due: today(), source: "reading" });
    await notifySensorTask(t.db, t.app.config, fresh.id, new Date());
    expect(calls()).toHaveLength(1);
  });

  it("the digest keeps a low level a sensor found", async () => {
    await awayBetween("2027-03-20", "2027-03-28");
    await oneOff({ kind: "top_up", due: "2027-03-25", source: "reading" });
    expect(await runDigest(t.db, t.app.config, new Date("2027-03-25T07:00:00Z"))).toBe("sent");
    expect(calls()[0]!.body).toContain("Pepper bucket");
  });

  it("assistants hear that the grower is away", async () => {
    const c = await mcpClient(t, (await makeKey(t)).token);
    const due = async () => {
      const res = await c.callTool({ name: "whats_due", arguments: {} });
      return JSON.parse((res.content as { text: string }[])[0]!.text) as { away?: { until: string } };
    };
    expect((await due()).away).toBeUndefined();
    await h.ok("PUT", "/api/away", { until: addDays(today(), 4) });
    expect((await due()).away?.until).toBe(addDays(today(), 4));
    await c.close();
  });
});
