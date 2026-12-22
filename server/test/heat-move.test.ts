import type { HeaterWarms } from "@rhizel/shared";
import { desc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { activity, equipmentPeriod, equipmentServes } from "../src/db/schema.js";
import { careApi } from "./careHelpers.js";
import { heatApi } from "./heatHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";
import { makeKey, mcpClient } from "./mcpClient.js";

let t: TestApp;
const c = careApi(() => t);
const { ok, room, vessel } = c;
const { heater, tray, warms, heatOf, putOn, takeOff } = heatApi(c);
beforeAll(async () => {
  t = await makeTestApp({ species: true });
});
afterAll(() => t?.close());

const periods = (id: string) =>
  t.db
    .select()
    .from(equipmentPeriod)
    .where(eq(equipmentPeriod.equipmentId, id))
    .orderBy(desc(equipmentPeriod.startsAt));
const picks = async (id: string) =>
  (await t.db.select().from(equipmentServes).where(eq(equipmentServes.equipmentId, id))).map(
    (p) => `${p.targetType}:${p.targetId}`,
  );
const ids = (w: { places: { id: string }[] }) => w.places.map((p) => p.id).sort();

describe("what a heater warms", () => {
  it("is set as one list, through the equipment update: a new period and an Activity entry", async () => {
    const r = await room();
    const [a, b] = [await vessel(r), await vessel(r)];
    const mat = await heater(r, [tray(a.id)], { setpoint_c: 26 });
    const w = (await warms(mat.id, [tray(b.id)])) as HeaterWarms;
    expect(w).toMatchObject({ equipment_id: mat.id, setpoint_c: 26 });
    expect(w.places).toMatchObject([{ type: "vessel", id: b.id, batches: 0 }]);
    const [now, before] = await periods(mat.id);
    expect(now!.serves).toEqual([tray(b.id)]);
    expect(before!.serves).toEqual([tray(a.id)]);
    expect(w.places[0]!.since).toBe(now!.startsAt.toISOString());
    const [entry] = await t.db.select().from(activity).orderBy(desc(activity.time)).limit(1);
    expect(entry).toMatchObject({ action: "equipment.update", targetId: mat.id });
  });

  it("keeps since-when over changes that don't move the tray, and saving the same list changes nothing", async () => {
    const r = await room();
    const [a, b] = [await vessel(r), await vessel(r)];
    const mat = await heater(r, [tray(a.id)]);
    const first = (await periods(mat.id)).at(-1)!.startsAt.toISOString();
    await ok("PATCH", `/api/equipment/${mat.id}`, { watts: 25 });
    const w = (await warms(mat.id, [tray(a.id), tray(b.id)])) as HeaterWarms;
    expect(w.places.find((p) => p.id === a.id)!.since).toBe(first);
    expect(w.places.find((p) => p.id === b.id)!.since).not.toBe(first);
    const n = (await periods(mat.id)).length;
    await warms(mat.id, [tray(a.id), tray(b.id)]);
    expect(await periods(mat.id)).toHaveLength(n);
  });

  it("an empty list takes everything off", async () => {
    const r = await room();
    const mat = await heater(r, [tray((await vessel(r)).id)]);
    expect(((await warms(mat.id, [])) as HeaterWarms).places).toEqual([]);
    expect(await picks(mat.id)).toEqual([]);
  });

  it("a picked area stays while all of it is warm, and becomes the rest when one tray leaves", async () => {
    const r = await room();
    const shelf = (await ok("POST", "/api/areas", { location_id: r, name: "Shelf" }, 201)) as { id: string };
    const [a, b, other] = [await vessel(r), await vessel(r), await vessel(r)];
    for (const v of [a, b]) await ok("PATCH", `/api/vessels/${v.id}`, { area_id: shelf.id });
    const mat = await heater(r, [{ type: "area", id: shelf.id }]);
    const w = (await warms(mat.id, [tray(a.id), tray(b.id), tray(other.id)])) as HeaterWarms;
    expect(ids(w)).toEqual([a.id, b.id, other.id].sort());
    expect((await picks(mat.id)).sort()).toEqual([`area:${shelf.id}`, `vessel:${other.id}`].sort());
    await takeOff(a.id);
    expect((await picks(mat.id)).sort()).toEqual([`vessel:${b.id}`, `vessel:${other.id}`].sort());
  });

  it("refuses a list made from what it no longer warms", async () => {
    const r = await room();
    const [a, b, d] = [await vessel(r), await vessel(r), await vessel(r)];
    const mat = await heater(r, [tray(a.id)]);
    const put = (was: unknown, status: number) =>
      ok("PUT", `/api/equipment/${mat.id}/warms`, { places: [tray(a.id), tray(d.id)], was }, status);
    // Someone else added b meanwhile: saving the old list would drop it.
    await warms(mat.id, [tray(a.id), tray(b.id)]);
    await put([tray(a.id)], 409);
    await put([tray(a.id), tray(d.id)], 409);
    expect(ids((await ok("GET", `/api/equipment/${mat.id}/warms`)) as HeaterWarms)).toEqual([a.id, b.id].sort());
    // The order doesn't matter.
    expect(ids((await put([tray(b.id), tray(a.id)], 200)) as HeaterWarms)).toEqual([a.id, d.id].sort());
  });

  it("refuses other equipment, a whole-room heater, a retired one and a tray in another room", async () => {
    const r = await room();
    const v = await vessel(r);
    const light = await heater(r, [], { kind: "light" });
    const whole = await heater(r, [], { whole_room: true });
    const old = await heater(r, []);
    await ok("POST", `/api/equipment/${old.id}/retire`);
    for (const e of [light, whole, old]) await warms(e.id, [tray(v.id)], 400);
    await warms((await heater(r, [])).id, [tray((await vessel(await room())).id)], 400);
  });
});

describe("from the tray's side", () => {
  it("move it here, warm both, take off", async () => {
    const r = await room();
    const [a, b] = [await vessel(r), await vessel(r)];
    const mat = await heater(r, [tray(a.id)]);
    const whole = await heater(r, [], { whole_room: true });
    const before = await heatOf(b.id);
    expect(before.on).toEqual([]);
    expect(before.heaters.map((h) => h.equipment_id)).toEqual([mat.id]);
    expect(before.whole_room).toEqual([{ equipment_id: whole.id, name: whole.name }]);

    const both = await putOn(b.id, mat.id, true);
    expect(both.on).toMatchObject([{ equipment_id: mat.id }]);
    expect(both.on[0]!.since).toBeTruthy();
    expect(ids(both.heaters[0]!)).toEqual([a.id, b.id].sort());

    expect(ids((await putOn(b.id, mat.id)).heaters[0]!)).toEqual([b.id]);
    expect((await heatOf(a.id)).on).toEqual([]);
    const off = await takeOff(b.id);
    expect(off.on).toEqual([]);
    expect(off.heaters[0]!.places).toEqual([]);
  });

  it("an archived tray is on no heater, whatever was picked for it", async () => {
    const r = await room();
    const v = await vessel(r);
    await heater(r, [tray(v.id)]);
    await ok("PATCH", `/api/vessels/${v.id}`, { status: "archived" });
    expect((await heatOf(v.id)).on).toEqual([]);
  });
});

describe("move_heat", () => {
  it("only, add and take_off", async () => {
    const key = await makeKey(t);
    const client = await mcpClient(t, key.token);
    const call = async (args: object) => {
      const res = (await client.callTool({ name: "move_heat", arguments: args as never })) as {
        isError?: boolean;
        content: { text: string }[];
      };
      expect(res.isError, res.content[0]!.text).toBeFalsy();
      return JSON.parse(res.content[0]!.text) as HeaterWarms;
    };
    const r = await room();
    const [a, b] = [await vessel(r), await vessel(r)];
    const mat = await heater(r, [tray(a.id)]);
    const equipment_id = mat.id;
    expect(ids(await call({ equipment_id, places: [tray(b.id)], mode: "add" }))).toEqual([a.id, b.id].sort());
    expect(ids(await call({ equipment_id, places: [tray(a.id)], mode: "take_off" }))).toEqual([b.id]);
    expect(ids(await call({ equipment_id, places: [tray(a.id)] }))).toEqual([a.id]);
    await client.close();
  });
});
