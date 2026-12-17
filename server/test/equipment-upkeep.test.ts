import { randomUUID } from "node:crypto";
import { addDays, todayIn } from "@rhizel/shared";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { USER, withActor } from "../src/activity/context.js";
import { careStatus, listRules } from "../src/care/rules.js";
import { createOneOffTask } from "../src/care/tasks.js";
import { careEvents } from "../src/care/timeline.js";
import { alert, calibration, careRule, equipment, maintenance, task } from "../src/db/schema.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";

let t: TestApp;
const { api, ok, room, tool } = careApi(() => t);
beforeAll(async () => {
  t = await makeTestApp({ species: true });
});
afterAll(() => t?.close());

type Task = {
  id: string;
  kind: string;
  text: string | null;
  due: string;
  scope: { type: string; id: string; name: string; room: string };
};
const today = () => todayIn("UTC");
const tasksOf = async (id: string, days = 2) =>
  ((await ok("GET", `/api/tasks?days=${days}`)) as Task[]).filter((x) => x.scope.id === id);
const rule = (id: string, kind: string, extra: object = {}) =>
  api("POST", "/api/care/rules", { scope_type: "equipment", scope_id: id, kind, every_days: 30, ...extra });
/** Make a rule due `late` days ago. */
const makeDue = (id: string, kind: string, late = 1, every = 3) =>
  t.db
    .update(careRule)
    .set({ everyDays: every, anchorAt: new Date(Date.now() - (every + late) * 86_400_000) })
    .where(and(eq(careRule.scopeId, id), eq(careRule.kind, kind)));
const log = (id: string, kind: string, extra: object = {}) =>
  api("POST", "/api/maintenance", { scope_type: "equipment", scope_id: id, kind, ...extra });

describe("upkeep on equipment", () => {
  it("a tool can have a clean rule and shows its next due", async () => {
    const r = await room("Bench");
    const pen = await tool(r);
    expect((await rule(pen.id, "clean")).statusCode).toBe(201);
    const [group] = await careStatus(t.db, t.app.config, "equipment", pen.id);
    expect(group!.scope).toMatchObject({ type: "equipment", id: pen.id, name: "pH pen" });
    expect(group!.kinds).toHaveLength(1);
    expect(group!.kinds[0]).toMatchObject({
      kind: "clean",
      every_days: 30,
      due: addDays(today(), 30),
      state: "ok",
      paused: null,
    });
  });

  it("a rule on equipment accepts calibrate, clean, check and custom", async () => {
    const pen = await tool();
    for (const kind of ["calibrate", "clean", "check"]) expect((await rule(pen.id, kind)).statusCode, kind).toBe(201);
    expect((await rule(pen.id, "custom", { text: "Replace the cap" })).statusCode).toBe(201);
  });

  it("a rule on equipment refuses water, fertilize, flush, prune and the rest with 400", async () => {
    const pen = await tool();
    for (const kind of [
      "water",
      "fertilize",
      "flush",
      "prune",
      "top_up",
      "reservoir_change",
      "reading",
      "ph_adjust",
      "ec_adjust",
      "check_trays",
      "rotate",
      "repot",
      "wipe_leaves",
      "mist",
      "change_water",
      "treat",
    ]) {
      const res = await rule(pen.id, kind);
      expect(res.statusCode, kind).toBe(400);
      expect(res.json().error.message, kind).toMatch(/cleaning, checking, calibrating/);
    }
    expect(await t.db.select().from(careRule).where(eq(careRule.scopeId, pen.id))).toHaveLength(0);
  });

  it("a custom rule on equipment carries its text", async () => {
    const pen = await tool();
    const r = (await rule(pen.id, "custom", { text: "Wipe the probe" })).json();
    expect(r).toMatchObject({ scope_type: "equipment", kind: "custom", text: "Wipe the probe" });
    expect((await rule(pen.id, "custom")).statusCode).toBe(400);
    await makeDue(pen.id, "custom");
    expect((await tasksOf(pen.id)).map((x) => [x.kind, x.text])).toEqual([["custom", "Wipe the probe"]]);
  });

  it("a one-off task on equipment is created and completed", async () => {
    const pen = await tool(await room("Shelf room"));
    const created = await withActor(USER, async () => {
      return createOneOffTask(t.db, { scope_type: "equipment", scope_id: pen.id, kind: "check", due: today() });
    });
    const [open] = await tasksOf(pen.id, 0);
    expect(open).toMatchObject({
      id: created.id,
      kind: "check",
      scope: { type: "equipment", name: "pH pen", room: "Shelf room" },
    });
    await ok("POST", `/api/tasks/${created.id}/done`, {}, 201);
    expect(await tasksOf(pen.id)).toEqual([]);
    const logs = await t.db.select().from(maintenance).where(eq(maintenance.scopeId, pen.id));
    expect(logs.map((l) => [l.scopeType, l.kind])).toEqual([["equipment", "check"]]);
  });

  it("a one-off reading task on equipment is refused", async () => {
    const pen = await tool();
    await expect(
      withActor(USER, () =>
        createOneOffTask(t.db, { scope_type: "equipment", scope_id: pen.id, kind: "reading", due: today() }),
      ),
    ).rejects.toMatchObject({ statusCode: 400 });
    // A reading task row that got in by hand is refused when done, too.
    const [row] = await t.db
      .insert(task)
      .values({ scopeType: "equipment", scopeId: pen.id, kind: "reading", due: today(), source: "one_off" })
      .returning();
    expect((await api("POST", `/api/tasks/${row!.id}/done`, {})).statusCode).toBe(400);
  });

  it("completing a task on equipment logs it and moves the next due", async () => {
    const pen = await tool();
    await rule(pen.id, "clean");
    await makeDue(pen.id, "clean", 2);
    const [due] = await tasksOf(pen.id, 0);
    expect(due).toMatchObject({ kind: "clean", scope: { type: "equipment", id: pen.id } });
    await ok("POST", `/api/tasks/${due!.id}/done`, {}, 201);
    expect(await tasksOf(pen.id, 0)).toEqual([]);
    const [group] = await careStatus(t.db, t.app.config, "equipment", pen.id);
    expect(group!.kinds[0]).toMatchObject({ kind: "clean", last_done: today(), due: addDays(today(), 3), state: "ok" });
    expect(await t.db.select().from(maintenance).where(eq(maintenance.scopeId, pen.id))).toHaveLength(1);
  });

  it("logging care on equipment writes a maintenance row with the equipment room as its place", async () => {
    const r = await room("Workshop");
    const pen = await tool(r);
    const m = (await log(pen.id, "clean", { note: "Rinsed" })).json();
    expect(m.scope).toMatchObject({ type: "equipment", id: pen.id });
    const page = await ok("GET", `/api/activity?target_type=equipment&target_id=${pen.id}&limit=20`);
    const entry = page.entries.find((e: { action: string }) => e.action === "care.log");
    expect(entry).toBeTruthy();
    expect(entry.target).toMatchObject({ type: "equipment", id: pen.id, label: "pH pen" });
    expect(entry.place_id).toBe(r);
    const list = await t.db.select().from(maintenance).where(eq(maintenance.scopeId, pen.id));
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ scopeType: "equipment", kind: "clean", note: "Rinsed" });
  });

  it("logging care on equipment refuses a kind it can't have", async () => {
    const pen = await tool();
    for (const kind of ["water", "top_up", "reading", "repot"])
      expect((await log(pen.id, kind)).statusCode, kind).toBe(400);
    expect(await t.db.select().from(maintenance).where(eq(maintenance.scopeId, pen.id))).toHaveLength(0);
  });

  it("a calibrate log on equipment stores slope_pct", async () => {
    const pen = await tool();
    const res = await log(pen.id, "calibrate", { data: { slope_pct: 97.5 } });
    expect(res.statusCode).toBe(201);
    const [row] = await t.db.select().from(maintenance).where(eq(maintenance.scopeId, pen.id));
    expect(row!.data).toMatchObject({ slope_pct: 97.5 });
    expect((await log(pen.id, "calibrate", { data: { slope_pct: 151 } })).statusCode).toBe(400);
  });

  it("a hand pen calibration on equipment never changes any node calibration_due", async () => {
    const before = { alerts: await t.db.select().from(alert), cals: await t.db.select().from(calibration) };
    const pen = await tool();
    await rule(pen.id, "calibrate");
    await log(pen.id, "calibrate", { data: { slope_pct: 99 } });
    expect({ alerts: await t.db.select().from(alert), cals: await t.db.select().from(calibration) }).toEqual(before);
  });

  it("equipment gets no template rules and no empty pause", async () => {
    const pen = await tool();
    expect(await listRules(t.db, "equipment", pen.id)).toEqual([]);
    expect(await careStatus(t.db, t.app.config, "equipment", pen.id)).toMatchObject([{ kinds: [] }]);
    await rule(pen.id, "check");
    const [group] = await careStatus(t.db, t.app.config, "equipment", pen.id);
    expect(group!.kinds[0]!.paused).toBeNull();
    expect(await t.db.select().from(careRule).where(eq(careRule.scopeId, pen.id))).toHaveLength(1);
  });

  it("a retired tool makes no tasks and keeps its rules and history", async () => {
    const pen = await tool();
    await rule(pen.id, "clean");
    await makeDue(pen.id, "clean");
    await log(pen.id, "check");
    expect(await tasksOf(pen.id, 0)).toHaveLength(1);
    await ok("POST", `/api/equipment/${pen.id}/retire`);
    expect(await tasksOf(pen.id, 30)).toEqual([]);
    expect(await t.db.select().from(careRule).where(eq(careRule.scopeId, pen.id))).toHaveLength(1);
    expect(await t.db.select().from(maintenance).where(eq(maintenance.scopeId, pen.id))).toHaveLength(1);
    // History can still be added to a retired tool.
    expect((await log(pen.id, "clean")).statusCode).toBe(201);
  });

  it("restoring a tool resumes its rules with the clock where it was", async () => {
    const pen = await tool();
    await rule(pen.id, "clean");
    await makeDue(pen.id, "clean", 4);
    const [before] = await t.db.select().from(careRule).where(eq(careRule.scopeId, pen.id));
    await ok("POST", `/api/equipment/${pen.id}/retire`);
    await ok("POST", `/api/equipment/${pen.id}/restore`);
    const [after] = await t.db.select().from(careRule).where(eq(careRule.scopeId, pen.id));
    expect(after!.anchorAt).toEqual(before!.anchorAt);
    expect(await tasksOf(pen.id, 0)).toHaveLength(1);
  });

  it("snooze and skip work on equipment tasks", async () => {
    const pen = await tool();
    await rule(pen.id, "clean");
    await rule(pen.id, "check");
    await makeDue(pen.id, "clean");
    await makeDue(pen.id, "check");
    const open = await tasksOf(pen.id, 0);
    expect(open).toHaveLength(2);
    const clean = open.find((x) => x.kind === "clean")!;
    const check = open.find((x) => x.kind === "check")!;
    await ok("POST", `/api/tasks/${clean.id}/snooze`, { days: 3 }, 204);
    await ok("POST", `/api/tasks/${check.id}/skip`, {}, 204);
    expect(await tasksOf(pen.id, 0)).toEqual([]);
    expect((await tasksOf(pen.id, 5)).map((x) => x.kind)).toContain("check");
    expect((await tasksOf(pen.id, 5)).find((x) => x.kind === "clean")?.due).toBe(addDays(today(), 3));
  });

  it("status for equipment returns rules, last logs and next due", async () => {
    const pen = await tool();
    await rule(pen.id, "calibrate", { every_days: 14 });
    await log(pen.id, "clean");
    const [group] = await careStatus(t.db, t.app.config, "equipment", pen.id);
    const byKind = Object.fromEntries(group!.kinds.map((k) => [k.kind, k]));
    expect(byKind.calibrate).toMatchObject({ every_days: 14, due: addDays(today(), 14), last_done: null });
    expect(byKind.clean).toMatchObject({ rule_id: null, last_done: today(), due: null });
  });

  it("the care timeline for equipment lists its logs", async () => {
    const pen = await tool();
    await log(pen.id, "clean", { note: "Rinsed" });
    await log(pen.id, "calibrate", { data: { slope_pct: 96 } });
    const events = await careEvents(t.db, [{ type: "equipment", id: pen.id, name: pen.name }]);
    expect(events.map((e) => e.data.kind).sort()).toEqual(["calibrate", "clean"]);
    expect(events[0]!.data).toMatchObject({ scope_type: "equipment", scope_id: pen.id, scope_name: "pH pen" });
  });

  it("the offline idempotency key replays a care log on equipment once", async () => {
    const pen = await tool();
    const key = randomUUID();
    const send = () =>
      t.app.inject({
        method: "POST",
        url: "/api/maintenance",
        headers: { cookie: t.cookie, "idempotency-key": key },
        payload: { scope_type: "equipment", scope_id: pen.id, kind: "clean" },
      });
    expect((await send()).statusCode).toBe(201);
    expect((await send()).statusCode).toBe(201);
    expect(await t.db.select().from(maintenance).where(eq(maintenance.scopeId, pen.id))).toHaveLength(1);
  });

  it("unknown equipment id returns 404 for rules, logs and tasks", async () => {
    const ghost = randomUUID();
    expect((await rule(ghost, "clean")).statusCode).toBe(404);
    expect((await log(ghost, "clean")).statusCode).toBe(404);
    await expect(
      withActor(USER, () =>
        createOneOffTask(t.db, { scope_type: "equipment", scope_id: ghost, kind: "check", due: today() }),
      ),
    ).rejects.toMatchObject({ statusCode: 404 });
    // Not a row in equipment, so nothing was written.
    expect(await t.db.select().from(equipment).where(eq(equipment.id, ghost))).toEqual([]);
  });
});
