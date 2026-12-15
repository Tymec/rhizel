import { addDays, todayIn } from "@rhizel/shared";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { careRule } from "../src/db/schema.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";

let t: TestApp;
const { api, ok, room, tool } = careApi(() => t);
beforeAll(async () => {
  t = await makeTestApp({ species: true });
});
afterAll(() => t?.close());

const today = () => todayIn("UTC");
const addRule = (id: string, kind: string, extra: object = {}) =>
  api("POST", "/api/care/rules", { scope_type: "equipment", scope_id: id, kind, every_days: 30, ...extra });
const makeDue = (id: string, kind: string, every = 3, late = 1) =>
  t.db
    .update(careRule)
    .set({ everyDays: every, anchorAt: new Date(Date.now() - (every + late) * 86_400_000) })
    .where(and(eq(careRule.scopeId, id), eq(careRule.kind, kind)));

describe("care routes with equipment", () => {
  it("GET /api/care/status accepts scope_type equipment", async () => {
    const pen = await tool(await room("Bench"));
    await addRule(pen.id, "clean");
    const groups = await ok("GET", `/api/care/status?scope_type=equipment&scope_id=${pen.id}`);
    expect(groups).toHaveLength(1);
    expect(groups[0].scope).toMatchObject({ type: "equipment", id: pen.id, name: "pH pen" });
    expect(groups[0].kinds[0]).toMatchObject({ kind: "clean", every_days: 30, due: addDays(today(), 30) });
  });

  it("GET /api/care/rules and /api/maintenance accept scope_type equipment", async () => {
    const pen = await tool();
    await addRule(pen.id, "calibrate");
    const rules = await ok("GET", `/api/care/rules?scope_type=equipment&scope_id=${pen.id}`);
    expect(rules).toHaveLength(1);
    expect(rules[0]).toMatchObject({ scope_type: "equipment", scope_id: pen.id, kind: "calibrate" });
    await api("POST", "/api/maintenance", { scope_type: "equipment", scope_id: pen.id, kind: "clean" });
    await api("POST", "/api/maintenance", { scope_type: "equipment", scope_id: pen.id, kind: "check" });
    const all = await ok("GET", `/api/maintenance?scope_type=equipment&scope_id=${pen.id}`);
    expect(all.map((m: { kind: string }) => m.kind).sort()).toEqual(["check", "clean"]);
    const one = await ok("GET", `/api/maintenance?scope_type=equipment&scope_id=${pen.id}&kind=clean`);
    expect(one).toHaveLength(1);
  });

  it("GET /api/readings/latest still refuses scope_type equipment with 400", async () => {
    const pen = await tool();
    const res = await api("GET", `/api/readings/latest?scope_type=equipment&scope_id=${pen.id}`);
    expect(res.statusCode).toBe(400);
  });

  it("POST /api/readings still refuses scope_type equipment with 400", async () => {
    const pen = await tool();
    const res = await api("POST", "/api/readings", { scope_type: "equipment", scope_id: pen.id, ph: 6 });
    expect(res.statusCode).toBe(400);
  });

  it("the care summary keys equipment as equipment:id and counts its due tasks", async () => {
    const pen = await tool(await room("Summary room"));
    const idle = await tool();
    await addRule(pen.id, "clean");
    await makeDue(pen.id, "clean");
    const summary = await ok("GET", "/api/care/summary");
    expect(summary[`equipment:${pen.id}`]).toMatchObject({
      worst: { kind: "clean", state: "overdue" },
      due_count: 1,
      reading: null,
    });
    expect(summary[`equipment:${idle.id}`]).toMatchObject({ worst: null, due_count: 0, reading: null });
  });

  it("whats due lists equipment tasks with the equipment name and room", async () => {
    const pen = await tool(await room("Due room"));
    await addRule(pen.id, "check");
    await makeDue(pen.id, "check");
    const tasks = await ok("GET", "/api/tasks?days=2");
    const mine = tasks.filter((x: { scope: { id: string } }) => x.scope.id === pen.id);
    expect(mine).toHaveLength(1);
    expect(mine[0].scope).toMatchObject({ type: "equipment", name: "pH pen", room: "Due room" });
  });
});
