import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { activity, area, equipmentPeriod, equipmentServes, system, vessel } from "../src/db/schema.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";
import { dayCost, lampOn, split, today, yesterday } from "./reachHelpers.js";

let t: TestApp;
const { api, ok, room, tote, vessel: tray, plant } = careApi(() => t);
beforeAll(async () => {
  t = await makeTestApp({ species: true });
});
afterAll(() => t?.close());

type Area = {
  id: string;
  location_id: string;
  name: string;
  kind: string;
  sort: number;
  systems: number;
  vessels: number;
  plants: number;
};
const addArea = async (location_id: string, name: string, extra: object = {}) =>
  (await ok("POST", "/api/areas", { location_id, name, ...extra }, 201)) as Area;
const entries = (action: string, id: string) =>
  t.db
    .select()
    .from(activity)
    .where(and(eq(activity.action, action), eq(activity.targetId, id)));

describe("areas", () => {
  it("new areas list in creation order; names are unique per room, ignoring case", async () => {
    const r = await room();
    const a = await addArea(r, "  Top shelf ", { kind: "shelf" });
    const b = await addArea(r, "Windowsill");
    expect([a.sort, b.sort]).toEqual([0, 1]);
    expect(a).toMatchObject({ name: "Top shelf", kind: "shelf", systems: 0, vessels: 0, plants: 0 });
    expect(b.kind).toBe("other");
    expect((await api("POST", "/api/areas", { location_id: r, name: "top SHELF" })).statusCode).toBe(409);
    await addArea(await room(), "Top shelf");
    expect((await api("POST", "/api/areas", { location_id: crypto.randomUUID(), name: "X" })).statusCode).toBe(400);
    expect((await api("POST", "/api/areas", { location_id: r, name: "x".repeat(61) })).statusCode).toBe(400);
    const list = (await ok("GET", `/api/areas?location_id=${r}`)) as Area[];
    expect(list.map((x) => x.name)).toEqual(["Top shelf", "Windowsill"]);
    expect((await entries("area.create", a.id))[0]).toMatchObject({ placeId: r, targetLabel: "Top shelf" });
  });

  it("renames and changes kind, logged; a taken name is refused", async () => {
    const r = await room();
    const a = await addArea(r, "Shelf");
    await addArea(r, "Floor");
    const got = (await ok("PATCH", `/api/areas/${a.id}`, { name: "Low shelf", kind: "shelf" })) as Area;
    expect(got).toMatchObject({ name: "Low shelf", kind: "shelf" });
    const [e] = await entries("area.update", a.id);
    expect(e!.data).toEqual({ changes: { name: ["Shelf", "Low shelf"], kind: ["other", "shelf"] } });
    expect((await api("PATCH", `/api/areas/${a.id}`, { name: "floor" })).statusCode).toBe(409);
    expect((await api("PATCH", `/api/areas/${a.id}`, { name: "LOW SHELF" })).statusCode).toBe(200);
    expect((await api("PATCH", `/api/areas/${a.id}`, {})).statusCode).toBe(400);
    expect((await api("PATCH", `/api/areas/${crypto.randomUUID()}`, { kind: "floor" })).statusCode).toBe(404);
  });

  it("deleting an area leaves what it held in the room, with no area", async () => {
    const r = await room();
    const a = await addArea(r, "Shelf");
    const s = await tote(r);
    const v = await tray(r);
    await t.db.update(system).set({ areaId: a.id }).where(eq(system.id, s.id));
    await t.db.update(vessel).set({ areaId: a.id, status: "archived" }).where(eq(vessel.id, v.id));
    await ok("DELETE", `/api/areas/${a.id}`, undefined, 204);
    const [sr] = await t.db.select().from(system).where(eq(system.id, s.id));
    const [vr] = await t.db.select().from(vessel).where(eq(vessel.id, v.id));
    expect([sr!.areaId, sr!.locationId, vr!.areaId, vr!.locationId]).toEqual([null, r, null, r]);
    expect((await entries("area.delete", a.id))[0]!.data).toMatchObject({ held: 2 });
    expect((await api("DELETE", `/api/areas/${a.id}`)).statusCode).toBe(404);
  });

  it("a room with only empty areas can be deleted, and its areas go with it", async () => {
    const r = await room();
    await addArea(r, "Shelf");
    await addArea(r, "Floor");
    await ok("DELETE", `/api/locations/${r}`, undefined, 204);
    expect(await t.db.select().from(area).where(eq(area.locationId, r))).toEqual([]);
  });
});

describe("systems and vessels in an area", () => {
  it("are created in an area of their room, never another room's", async () => {
    const r = await room();
    const a = await addArea(r, "Top shelf");
    const other = await addArea(await room(), "Floor");
    const s = (await tote(r, { area_id: a.id })) as unknown as { area_id: string; area_name: string };
    expect([s.area_id, s.area_name]).toEqual([a.id, "Top shelf"]);
    const v = (await tray(r, { area_id: a.id })) as unknown as { area_id: string; area_name: string };
    expect([v.area_id, v.area_name]).toEqual([a.id, "Top shelf"]);
    expect(
      (
        await api("POST", "/api/vessels", {
          location_id: r,
          name: "T",
          kind: "jar",
          medium: "water",
          area_id: other.id,
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await api("POST", "/api/vessels", {
          location_id: r,
          name: "T",
          kind: "jar",
          medium: "water",
          area_id: crypto.randomUUID(),
        })
      ).statusCode,
    ).toBe(400);
    const list = (await ok("GET", `/api/areas?location_id=${r}`)) as Area[];
    expect(list[0]).toMatchObject({ systems: 1, vessels: 1 });
  });

  it("a new room clears the area unless one in that room is given; the change is logged with names", async () => {
    const r1 = await room();
    const r2 = await room();
    const a1 = await addArea(r1, "Shelf");
    const a2 = await addArea(r2, "Sill");
    const s = await tote(r1, { area_id: a1.id });
    const v = await tray(r1, { area_id: a1.id });
    let sv = await ok("PATCH", `/api/systems/${s.id}`, { location_id: r2 });
    expect([sv.location_id, sv.area_id, sv.area_name]).toEqual([r2, null, null]);
    sv = await ok("PATCH", `/api/systems/${s.id}`, { location_id: r1, area_id: a1.id });
    expect(sv.area_name).toBe("Shelf");
    expect((await api("PATCH", `/api/systems/${s.id}`, { area_id: a2.id })).statusCode).toBe(400);
    let vv = await ok("PATCH", `/api/vessels/${v.id}`, { location_id: r2, area_id: a2.id });
    expect([vv.location_id, vv.area_name]).toEqual([r2, "Sill"]);
    vv = await ok("PATCH", `/api/vessels/${v.id}`, { area_id: null });
    expect(vv.area_id).toBeNull();
    const logged = await t.db
      .select()
      .from(activity)
      .where(and(eq(activity.action, "vessel.update"), eq(activity.targetId, v.id)));
    expect(logged[0]!.data).toMatchObject({
      changes: { area_id: [a1.id, a2.id] },
      areas: { from: "Shelf", to: "Sill" },
    });
  });

  it("a plant's placement carries the area of its tray; a retired system keeps its area", async () => {
    const r = await room();
    const a = await addArea(r, "Windowsill");
    const v = await tray(r, { area_id: a.id });
    const p = await plant({ type: "vessel", id: v.id });
    const got = await ok("GET", `/api/plants/${p.id}`);
    expect(got.placement).toMatchObject({ type: "vessel", area_id: a.id, area_name: "Windowsill" });
    const s = await tote(r, { area_id: a.id });
    const retired = await ok("POST", `/api/systems/${s.id}/retire`);
    expect([retired.status, retired.area_id]).toEqual(["retired", a.id]);
    expect(((await ok("GET", `/api/areas?location_id=${r}`)) as Area[])[0]).toMatchObject({
      systems: 0,
      vessels: 1,
      plants: 1,
    });
  });
});

describe("cost history as things move in and out of an area", () => {
  it("a tray moved in today shares today only; archiving drops it; un-archiving brings it back", async () => {
    const r = await room();
    const a = await addArea(r, "Shelf");
    const s = await tote(r, { area_id: a.id });
    const v = await tray(r);
    const lamp = await lampOn(t, r, [{ type: "area", id: a.id }]);
    const before = await dayCost(t, lamp, yesterday());
    expect(before).toEqual(split([`system:${s.id}`]));
    expect(await dayCost(t, lamp, today())).toEqual(split([`system:${s.id}`]));

    await ok("PATCH", `/api/vessels/${v.id}`, { area_id: a.id });
    expect(await dayCost(t, lamp, yesterday())).toEqual(before);
    expect(await dayCost(t, lamp, today())).toEqual(split([`system:${s.id}`, `vessel:${v.id}`]));

    await ok("PATCH", `/api/vessels/${v.id}`, { status: "archived" });
    expect(await dayCost(t, lamp, today())).toEqual(split([`system:${s.id}`]));
    await ok("PATCH", `/api/vessels/${v.id}`, { status: "active" });
    expect(await dayCost(t, lamp, today())).toEqual(split([`system:${s.id}`, `vessel:${v.id}`]));
    expect(await dayCost(t, lamp, yesterday())).toEqual(before);
  });

  it("a system created in the area, moved out, or retired changes today only", async () => {
    const r = await room();
    const a = await addArea(r, "Shelf");
    const v = await tray(r, { area_id: a.id });
    const lamp = await lampOn(t, r, [{ type: "area", id: a.id }]);
    const before = await dayCost(t, lamp, yesterday());
    const s = await tote(r, { area_id: a.id });
    expect(await dayCost(t, lamp, today())).toEqual(split([`system:${s.id}`, `vessel:${v.id}`]));
    await ok("PATCH", `/api/systems/${s.id}`, { area_id: null });
    expect(await dayCost(t, lamp, today())).toEqual(split([`vessel:${v.id}`]));
    await ok("PATCH", `/api/systems/${s.id}`, { area_id: a.id });
    await ok("POST", `/api/systems/${s.id}/retire`);
    expect(await dayCost(t, lamp, today())).toEqual(split([`vessel:${v.id}`]));
    const other = await room();
    await ok("PATCH", `/api/vessels/${v.id}`, { location_id: other });
    expect(await dayCost(t, lamp, today())).toEqual({ [`room:${r}`]: 40 });
    expect(await dayCost(t, lamp, yesterday())).toEqual(before);
  });
});

describe("moving several at once", () => {
  it("moves systems and vessels to an area in one go, with one activity entry", async () => {
    const r = await room();
    const a = await addArea(r, "Top shelf");
    const s = await tote(r);
    const v1 = await tray(r);
    const v2 = await tray(r);
    const items = [
      { type: "system", id: s.id },
      { type: "vessel", id: v1.id },
      { type: "vessel", id: v2.id },
    ];
    const got = await ok("POST", "/api/areas/move", { area_id: a.id, items });
    expect(got).toMatchObject({ count: 3, area: { id: a.id, systems: 1, vessels: 2 } });
    const moved = await t.db.select().from(activity).where(eq(activity.action, "area.move"));
    const mine = moved.filter((m) => m.targetId === a.id);
    expect(mine).toHaveLength(1);
    expect(mine[0]!.data).toMatchObject({ count: 3, from_areas: [] });
    expect(mine[0]!.placeId).toBe(r);

    await ok("POST", "/api/areas/move", { area_id: null, items: [items[1]] });
    const [vr] = await t.db.select().from(vessel).where(eq(vessel.id, v1.id));
    expect(vr!.areaId).toBeNull();
    const out = (await t.db.select().from(activity).where(eq(activity.action, "area.move"))).filter(
      (m) => m.targetId === r,
    );
    expect(out[0]!.data).toMatchObject({ count: 1, out: true, from_areas: [{ id: a.id, label: "Top shelf" }] });
    expect(mine[0]!.data).not.toHaveProperty("out");
  });

  it("is all or nothing: one item from another room, or a missing one, moves nothing", async () => {
    const r = await room();
    const a = await addArea(r, "Shelf");
    const here = await tray(r);
    const there = await tray(await room());
    const res = await api("POST", "/api/areas/move", {
      area_id: a.id,
      items: [
        { type: "vessel", id: here.id },
        { type: "vessel", id: there.id },
      ],
    });
    expect(res.statusCode).toBe(400);
    const missing = await api("POST", "/api/areas/move", {
      area_id: a.id,
      items: [
        { type: "vessel", id: here.id },
        { type: "system", id: crypto.randomUUID() },
      ],
    });
    expect(missing.statusCode).toBe(404);
    const [vr] = await t.db.select().from(vessel).where(eq(vessel.id, here.id));
    expect(vr!.areaId).toBeNull();
    expect((await api("POST", "/api/areas/move", { area_id: a.id, items: [] })).statusCode).toBe(400);
    const many = Array.from({ length: 101 }, () => ({ type: "vessel", id: crypto.randomUUID() }));
    expect((await api("POST", "/api/areas/move", { area_id: a.id, items: many })).statusCode).toBe(400);
    expect(
      (await api("POST", "/api/areas/move", { area_id: crypto.randomUUID(), items: [{ type: "vessel", id: here.id }] }))
        .statusCode,
    ).toBe(400);
  });

  it("a rack moved rooms clears its systems' areas; the lamp on it keeps what came along", async () => {
    const r1 = await room();
    const r2 = await room();
    const shelf = await addArea(r1, "Top shelf");
    const rack = await ok("POST", "/api/racks", { location_id: r1, name: "Rack" }, 201);
    const onRack = await tote(r1, { rack_id: rack.id, area_id: shelf.id });
    const free = await tray(r1, { area_id: shelf.id });
    const rackLamp = await lampOn(t, r1, [{ type: "area", id: shelf.id }], { rackId: rack.id });
    const leftLamp = await lampOn(t, r1, [{ type: "area", id: shelf.id }]);
    const both = split([`system:${onRack.id}`, `vessel:${free.id}`]);
    expect(await dayCost(t, rackLamp, yesterday())).toEqual(both);

    await ok("PATCH", `/api/racks/${rack.id}`, { location_id: r2 });
    const [sr] = await t.db.select().from(system).where(eq(system.id, onRack.id));
    expect([sr!.locationId, sr!.areaId]).toEqual([r2, null]);
    expect((await t.db.select().from(area).where(eq(area.id, shelf.id)))[0]!.locationId).toBe(r1);
    const picks = await t.db.select().from(equipmentServes).where(eq(equipmentServes.equipmentId, rackLamp));
    expect(picks.map((p) => [p.targetType, p.targetId])).toEqual([["system", onRack.id]]);
    expect(await dayCost(t, rackLamp, today())).toEqual(split([`system:${onRack.id}`]));
    expect(await dayCost(t, rackLamp, yesterday())).toEqual(both);
    expect(await dayCost(t, leftLamp, today())).toEqual(split([`vessel:${free.id}`]));
    expect(await dayCost(t, leftLamp, yesterday())).toEqual(both);
  });
});

describe("racks and areas, together", () => {
  it("a rack move waits for an area being deleted: areas are locked before the rack's systems", async () => {
    const r1 = await room();
    const r2 = await room();
    const shelf = await addArea(r1, "Shelf");
    const rack = await ok("POST", "/api/racks", { location_id: r1, name: "Rack" }, 201);
    const onRack = await tote(r1, { rack_id: rack.id, area_id: shelf.id });
    let release!: () => void;
    const held = new Promise<void>((r) => {
      release = r;
    });
    let locked!: () => void;
    const isLocked = new Promise<void>((r) => {
      locked = r;
    });
    // Holds the area as deleteArea does (its first step) until released.
    const holder = t.db.transaction(async (tx) => {
      await tx.select().from(area).where(eq(area.id, shelf.id)).for("update");
      locked();
      await held;
    });
    await isLocked;
    let done = false;
    const move = api("PATCH", `/api/racks/${rack.id}`, { location_id: r2 }).then((res) => {
      done = true;
      return res;
    });
    await new Promise((r) => setTimeout(r, 300));
    expect(done).toBe(false);
    // It waits before taking the system, so deleteArea could still take it.
    await t.db.transaction((tx) =>
      tx.select().from(system).where(eq(system.id, onRack.id)).for("update", { noWait: true }),
    );
    release();
    await holder;
    expect((await move).statusCode).toBe(200);
    const [sr] = await t.db.select().from(system).where(eq(system.id, onRack.id));
    expect([sr!.locationId, sr!.areaId]).toEqual([r2, null]);
  });
});

describe("an area scope that can't stay", () => {
  it("deleting an area keeps its lights lighting the same things, with no new period", async () => {
    const r = await room();
    const shelf = await addArea(r, "Top shelf");
    const s = await tote(r, { area_id: shelf.id });
    const v = await tray(r, { area_id: shelf.id });
    const lamp = await lampOn(t, r, [{ type: "area", id: shelf.id }]);
    const periods = async () =>
      (await t.db.select().from(equipmentPeriod).where(eq(equipmentPeriod.equipmentId, lamp))).length;
    const n = await periods();
    const before = await dayCost(t, lamp, today());
    expect(before).toEqual(split([`system:${s.id}`, `vessel:${v.id}`]));
    await ok("DELETE", `/api/areas/${shelf.id}`, undefined, 204);
    const picks = await t.db.select().from(equipmentServes).where(eq(equipmentServes.equipmentId, lamp));
    expect(picks.map((p) => `${p.targetType}:${p.targetId}`).sort()).toEqual(
      [`system:${s.id}`, `vessel:${v.id}`].sort(),
    );
    expect(await periods()).toBe(n);
    expect(await dayCost(t, lamp, today())).toEqual(before);
    const [e] = await entries("area.delete", shelf.id);
    expect(e!.data).toMatchObject({ held: 2, converted: [expect.stringMatching(/^Lamp/)] });
  });

  it("equipment moved to another room loses its area pick; yesterday stays", async () => {
    const r = await room();
    const shelf = await addArea(r, "Shelf");
    const s = await tote(r, { area_id: shelf.id });
    const lamp = await lampOn(t, r, [{ type: "area", id: shelf.id }]);
    const before = await dayCost(t, lamp, yesterday());
    const there = await room();
    const view = await ok("PATCH", `/api/equipment/${lamp}`, { location_id: there });
    expect(view.serves).toEqual([]);
    expect(await dayCost(t, lamp, today())).toEqual({ [`room:${there}`]: 40 });
    expect(await dayCost(t, lamp, yesterday())).toEqual(before);
    expect(before).toEqual(split([`system:${s.id}`]));
  });
});

describe("saving a device's picks", () => {
  it("a save that keeps an area it already picked waits for that area being deleted, then refuses it", async () => {
    const r = await room();
    const shelf = await addArea(r, "Shelf");
    const other = await tote(r);
    const lamp = await lampOn(t, r, [{ type: "area", id: shelf.id }]);
    let release!: () => void;
    const held = new Promise<void>((res) => {
      release = res;
    });
    let locked!: () => void;
    const isLocked = new Promise<void>((res) => {
      locked = res;
    });
    // Holds the area as deleteArea does (its first step) until released.
    const holder = t.db.transaction(async (tx) => {
      await tx.select().from(area).where(eq(area.id, shelf.id)).for("update");
      locked();
      await held;
      await tx.delete(area).where(eq(area.id, shelf.id));
    });
    await isLocked;
    let done = false;
    const save = api("PATCH", `/api/equipment/${lamp}`, {
      serves: [
        { type: "area", id: shelf.id },
        { type: "system", id: other.id },
      ],
    }).then((res) => {
      done = true;
      return res;
    });
    await new Promise((res) => setTimeout(res, 300));
    expect(done).toBe(false);
    release();
    await holder;
    expect((await save).statusCode).toBe(400);
    const picks = await t.db.select().from(equipmentServes).where(eq(equipmentServes.equipmentId, lamp));
    expect(picks.map((p) => p.targetId)).toEqual([shelf.id]);
  });

  it("a plant pick inside something the picks already cover is dropped, as the form does", async () => {
    const r = await room();
    const shelf = await addArea(r, "Shelf");
    const inArea = await tray(r, { area_id: shelf.id });
    const loose = await tray(r);
    const a = await plant({ type: "vessel", id: inArea.id }, { name: "In the area" });
    const b = await plant({ type: "vessel", id: loose.id }, { name: "Loose" });
    const c = await plant({ type: "vessel", id: loose.id }, { name: "Also loose" });
    const made = await ok(
      "POST",
      "/api/equipment",
      {
        location_id: r,
        kind: "light",
        name: "Lamp",
        serves: [
          { type: "area", id: shelf.id },
          { type: "plant", id: a.id },
          { type: "plant", id: b.id },
        ],
      },
      201,
    );
    const stored = async () =>
      (await t.db.select().from(equipmentServes).where(eq(equipmentServes.equipmentId, made.id)))
        .map((p) => `${p.targetType}:${p.targetId}`)
        .sort();
    expect(await stored()).toEqual([`area:${shelf.id}`, `plant:${b.id}`].sort());
    // Picking the loose tray as well covers its plants.
    await ok("PATCH", `/api/equipment/${made.id}`, {
      serves: [
        { type: "vessel", id: loose.id },
        { type: "plant", id: b.id },
        { type: "plant", id: c.id },
        { type: "plant", id: a.id },
      ],
    });
    expect(await stored()).toEqual([`plant:${a.id}`, `vessel:${loose.id}`].sort());
  });
});
