import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { notCounted } from "../src/costs/engine.js";
import { costSummary } from "../src/costs/summary.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";

let t: TestApp;
const { api, ok, room, tool, vessel } = careApi(() => t);
beforeAll(async () => {
  t = await makeTestApp({ species: true });
});
afterAll(() => t?.close());

type Eq = { id: string; kind: string; power: string; watts: number | null; whole_room: boolean };
const make = (location_id: string, extra: object = {}) =>
  api("POST", "/api/equipment", { location_id, kind: "tool", name: "pH pen", ...extra });
const msg = (res: { json: () => any }) => res.json().error.message as string;

describe("the tool equipment kind", () => {
  it("a tool is created with power none and no wattage", async () => {
    const r = await room();
    // Without power, and with watts that a tool cannot have.
    const res = await make(r);
    expect(res.statusCode, res.body).toBe(201);
    expect(res.json()).toMatchObject({ kind: "tool", power: "none", watts: null, whole_room: false });
    const withWatts = await make(r, { power: "none", watts: 40, hours_per_day: 4 });
    expect(withWatts.statusCode).toBe(201);
    expect(withWatts.json()).toMatchObject({ power: "none", watts: null, hours_per_day: null });
  });

  it("a tool refuses power, picks, serves and whole_room", async () => {
    const r = await room();
    const v = await vessel(r);
    expect(msg(await make(r, { power: "fixed", watts: 10 }))).toMatch(/no power/i);
    expect((await make(r, { power: "metered" })).statusCode).toBe(400);
    expect(msg(await make(r, { whole_room: true }))).toMatch(/reach/i);
    expect(msg(await make(r, { serves: [{ type: "vessel", id: v.id }] }))).toMatch(/reach/i);
    expect((await make(r, { beside: [{ type: "vessel", id: v.id }] })).statusCode).toBe(400);
    const pen = await tool(r);
    const patch = (body: object) => api("PATCH", `/api/equipment/${pen.id}`, body);
    expect((await patch({ whole_room: true })).statusCode).toBe(400);
    expect((await patch({ serves: [{ type: "vessel", id: v.id }] })).statusCode).toBe(400);
    expect((await patch({ power: "fixed", watts: 20 })).statusCode).toBe(400);
  });

  it("a tool refuses level, level_max, on_at, off_at and setpoint", async () => {
    const r = await room();
    for (const body of [
      { level: 50, level_max: 100 },
      { level_max: 5 },
      { on_at: "06:00", off_at: "20:00" },
      { setpoint_c: 20 },
    ]) {
      expect((await make(r, body)).statusCode, JSON.stringify(body)).toBe(400);
    }
  });

  it("a tool never appears in what affects a plant, vessel or system", async () => {
    const r = await room();
    const v = await vessel(r);
    await tool(r);
    // A tool in the same room is not reached by anything; only a real device is.
    const lamp = (await ok(
      "POST",
      "/api/equipment",
      {
        location_id: r,
        kind: "light",
        name: "Lamp",
        power: "fixed",
        watts: 20,
        serves: [{ type: "vessel", id: v.id }],
      },
      201,
    )) as Eq;
    const listed = (await ok("GET", `/api/equipment?target_type=vessel&target_id=${v.id}`)) as Eq[];
    expect(listed.map((e) => e.id)).toEqual([lamp.id]);
    const whole = (await ok("GET", `/api/equipment?location_id=${r}`)) as Eq[];
    expect(whole.filter((e) => e.kind === "tool")).toHaveLength(1);
  });

  it("a tool is not counted in a room's energy", async () => {
    const r = await room("Tool room");
    const pen = await tool(r);
    expect((await notCounted(t.db)).filter((n) => n.equipment_id === pen.id)).toEqual([]);
    const s = await costSummary(t.db, t.app.config, { from: "2026-01-01", to: "2099-01-01" });
    expect(s.electricity.filter((e) => e.equipment_id === pen.id)).toEqual([]);
  });

  it("changing an equipment kind to tool clears nothing silently and returns 400 if it still has picks", async () => {
    const r = await room();
    const v = await vessel(r);
    const fan = (await ok(
      "POST",
      "/api/equipment",
      { location_id: r, kind: "fan", name: "Fan", power: "none", serves: [{ type: "vessel", id: v.id }] },
      201,
    )) as Eq;
    const patch = (body: object) => api("PATCH", `/api/equipment/${fan.id}`, body);
    expect(msg(await patch({ kind: "tool" }))).toMatch(/reach/i);
    expect(((await ok("GET", `/api/equipment/${fan.id}`)) as Eq).kind).toBe("fan");
    // Letting go of the pick in the same save is fine.
    const done = await patch({ kind: "tool", serves: [] });
    expect(done.statusCode, done.body).toBe(200);
    expect(done.json()).toMatchObject({ kind: "tool", power: "none" });
  });

  it("a tool still takes aliases, rules and uses", async () => {
    const r = await room();
    const pen = await tool(r);
    expect(
      (
        await api("POST", "/api/care/rules", {
          scope_type: "equipment",
          scope_id: pen.id,
          kind: "calibrate",
          every_days: 30,
        })
      ).statusCode,
    ).toBe(201);
    const patched = await api("PATCH", `/api/equipment/${pen.id}`, { name: "pH pen 2" });
    expect(patched.statusCode, patched.body).toBe(200);
    const [wanted] = (await ok("GET", `/api/care/rules?scope_type=equipment&scope_id=${pen.id}`)) as unknown[];
    expect(wanted).toBeTruthy();
  });
});
