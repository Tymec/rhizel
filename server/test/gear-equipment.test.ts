import { randomUUID } from "node:crypto";
import { asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { equipmentPeriod, lightBeside } from "../src/db/schema.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";

let t: TestApp;
const { api, ok, room, tote, pot, plant, vessel } = careApi(() => t);
beforeAll(async () => {
  t = await makeTestApp({ species: true });
});
afterAll(() => t?.close());

const make = (location_id: string, extra: object = {}) =>
  ok("POST", "/api/equipment", { location_id, kind: "light", name: "Grow light", watts: 50, ...extra }, 201);

describe("equipment", () => {
  it("creates a light serving two systems, power fixed, in use since today", async () => {
    const r = await room();
    const a = await tote(r);
    const b = await tote(r);
    const e = await make(r, {
      hours_per_day: 16,
      serves: [
        { type: "system", id: a.id },
        { type: "system", id: b.id },
      ],
    });
    expect(e).toMatchObject({ power: "fixed", status: "active", watts: 50, rack_id: null, rack_name: null });
    expect(e.in_use_since).toMatch(/^\d{4}-\d\d-\d\d$/);
    expect(e.serves.map((s: { id: string }) => s.id).sort()).toEqual([a.id, b.id].sort());
    expect(e.serves[0].name).toBe("Tote");
  });

  it("refuses serve targets in another room, retired or dead", async () => {
    const r = await room();
    const other = await tote(await room());
    const bad = await api("POST", "/api/equipment", {
      location_id: r,
      kind: "fan",
      name: "Fan",
      serves: [{ type: "system", id: other.id }],
    });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error.message).toMatch(/own room/i);

    const mine = await tote(r);
    await ok("POST", `/api/systems/${mine.id}/retire`, {});
    const retired = await api("POST", "/api/equipment", {
      location_id: r,
      kind: "fan",
      name: "Fan",
      serves: [{ type: "system", id: mine.id }],
    });
    expect(retired.statusCode).toBe(400);
    expect(retired.json().error.message).toMatch(/retired/i);
  });

  it("serves a vessel and a placed plant; an unplaced plant is refused", async () => {
    const r = await room();
    const v = await vessel(r);
    const p = await pot(r);
    const pl = await plant({ type: "site", id: p.sites[0]!.id });
    const e = await make(r, {
      serves: [
        { type: "vessel", id: v.id },
        { type: "plant", id: pl.id },
      ],
    });
    expect(e.serves).toHaveLength(2);
    const free = await plant(null);
    const bad = await api("POST", "/api/equipment", {
      location_id: r,
      kind: "fan",
      name: "Fan",
      serves: [{ type: "plant", id: free.id }],
    });
    expect(bad.statusCode).toBe(400);
    const elsewhere = await plant({ type: "vessel", id: (await vessel(await room())).id });
    const bad2 = await api("PATCH", `/api/equipment/${e.id}`, { serves: [{ type: "plant", id: elsewhere.id }] });
    expect(bad2.statusCode).toBe(400);
  });

  it("refuses dead plants, archived vessels and unknown targets, each by name", async () => {
    const r = await room();
    const refuse = async (serves: object[]) => {
      const res = await api("POST", "/api/equipment", { location_id: r, kind: "fan", name: "Fan", serves });
      expect(res.statusCode).toBe(400);
      return res.json().error.message as string;
    };
    const p = await pot(r);
    const dead = await plant({ type: "site", id: p.sites[0]!.id });
    await ok("POST", `/api/plants/${dead.id}/end`, { status: "composted" });
    expect(await refuse([{ type: "plant", id: dead.id }])).toMatch(/living plant/);
    const v = await vessel(r);
    await ok("PATCH", `/api/vessels/${v.id}`, { status: "archived" });
    expect(await refuse([{ type: "vessel", id: v.id }])).toMatch(/archived vessel/);
    expect(await refuse([{ type: "system", id: randomUUID() }])).toMatch(/doesn't exist/);
  });

  it("refuses a rack from another room, accepts one from this room", async () => {
    const r = await room();
    const otherRack = await ok("POST", "/api/racks", { location_id: await room(), name: "R" }, 201);
    const bad = await api("POST", "/api/equipment", {
      location_id: r,
      kind: "light",
      name: "L",
      rack_id: otherRack.id,
    });
    expect(bad.statusCode).toBe(400);
    const mine = await ok("POST", "/api/racks", { location_id: r, name: "Shelf" }, 201);
    const e = await make(r, { rack_id: mine.id });
    expect(e).toMatchObject({ rack_id: mine.id, rack_name: "Shelf" });
  });

  it("filters by target and room; orders active, kind, name", async () => {
    const r = await room();
    const a = await tote(r);
    const b = await tote(r);
    const fan = await make(r, { kind: "fan", name: "Zed", serves: [{ type: "system", id: a.id }] });
    const light = await make(r, { name: "Beta", serves: [{ type: "system", id: a.id }] });
    const light2 = await make(r, { name: "Alpha" });
    const bySys = await ok("GET", `/api/equipment?target_type=system&target_id=${a.id}`);
    expect(bySys.map((e: { id: string }) => e.id).sort()).toEqual([fan.id, light.id].sort());
    expect(await ok("GET", `/api/equipment?target_type=system&target_id=${b.id}`)).toEqual([]);
    const all = await ok("GET", `/api/equipment?location_id=${r}`);
    expect(all.map((e: { id: string }) => e.id)).toEqual([light2.id, light.id, fan.id]);
  });

  it("retire hides it, include_retired brings it back; restore and repeats are quiet", async () => {
    const r = await room();
    const e = await make(r);
    const gone = await ok("POST", `/api/equipment/${e.id}/retire`);
    expect(gone).toMatchObject({ status: "retired" });
    expect(gone.retired_at).not.toBeNull();
    await ok("POST", `/api/equipment/${e.id}/retire`);
    expect(await ok("GET", `/api/equipment?location_id=${r}`)).toEqual([]);
    expect(await ok("GET", `/api/equipment?location_id=${r}&include_retired=true`)).toHaveLength(1);
    const back = await ok("POST", `/api/equipment/${e.id}/restore`);
    expect(back).toMatchObject({ status: "active", retired_at: null });
    const acts = await ok("GET", `/api/activity?place_id=${r}`);
    const actions = acts.entries.map((a: { action: string }) => a.action);
    expect(actions.filter((a: string) => a === "equipment.retire")).toHaveLength(1);
    await ok("POST", `/api/equipment/${e.id}/restore`);
    const again = (await ok("GET", `/api/activity?place_id=${r}`)).entries.map((a: { action: string }) => a.action);
    expect(again.filter((a: string) => a === "equipment.restore")).toHaveLength(1);
  });

  it("writes an electricity period on create and on each change that matters, not on a rename", async () => {
    const r = await room();
    const a = await tote(r);
    const e = await make(r, { hours_per_day: 12 });
    await ok("PATCH", `/api/equipment/${e.id}`, { name: "Renamed" });
    await ok("PATCH", `/api/equipment/${e.id}`, { watts: 80 });
    await ok("PATCH", `/api/equipment/${e.id}`, { serves: [{ type: "system", id: a.id }] });
    await ok("POST", `/api/equipment/${e.id}/retire`);
    await ok("POST", `/api/equipment/${e.id}/restore`);
    const rows = await t.db
      .select()
      .from(equipmentPeriod)
      .where(eq(equipmentPeriod.equipmentId, e.id))
      .orderBy(asc(equipmentPeriod.startsAt), asc(equipmentPeriod.id));
    expect(rows.map((p) => [p.active, p.watts, p.hoursPerDay, p.serves.length])).toEqual([
      [true, 50, 12, 0],
      [true, 80, 12, 0],
      [true, 80, 12, 1],
      [false, 80, 12, 1],
      [true, 80, 12, 1],
    ]);
    expect(rows[2]!.serves).toEqual([{ type: "system", id: a.id }]);
  });

  it("a rename of equipment that serves things adds no period", async () => {
    const r = await room();
    const a = await tote(r);
    const b = await tote(r);
    const e = await make(r, {
      hours_per_day: 12,
      serves: [
        { type: "system", id: b.id },
        { type: "system", id: a.id },
      ],
    });
    await ok("PATCH", `/api/equipment/${e.id}`, { name: "Renamed" });
    await ok("PATCH", `/api/equipment/${e.id}`, { notes: "On the left" });
    const rows = await t.db.select().from(equipmentPeriod).where(eq(equipmentPeriod.equipmentId, e.id));
    expect(rows).toHaveLength(1);
  });

  it("a system moving rooms drops the serve and starts a period", async () => {
    const r = await room();
    const other = await room();
    const a = await tote(r);
    const e = await make(r, { hours_per_day: 12, serves: [{ type: "system", id: a.id }] });
    await ok("PATCH", `/api/systems/${a.id}`, { location_id: other });
    const rows = await t.db.select().from(equipmentPeriod).where(eq(equipmentPeriod.equipmentId, e.id));
    expect(rows.map((p) => p.serves.length).sort()).toEqual([0, 1]);
  });

  it("patch: power none clears watts and hours; serves replaces the set; omitted power stays", async () => {
    const r = await room();
    const a = await tote(r);
    const b = await tote(r);
    const e = await make(r, { hours_per_day: 8, serves: [{ type: "system", id: a.id }] });
    const same = await ok("PATCH", `/api/equipment/${e.id}`, { name: "Renamed" });
    expect(same).toMatchObject({ name: "Renamed", power: "fixed", watts: 50 });
    const swapped = await ok("PATCH", `/api/equipment/${e.id}`, { serves: [{ type: "system", id: b.id }] });
    expect(swapped.serves.map((s: { id: string }) => s.id)).toEqual([b.id]);
    const none = await ok("PATCH", `/api/equipment/${e.id}`, { power: "none" });
    expect(none).toMatchObject({ power: "none", watts: null, hours_per_day: null });
    const fixed = await ok("PATCH", `/api/equipment/${e.id}`, { power: "fixed" });
    expect(fixed).toMatchObject({ power: "fixed", watts: null });
    expect((await api("PATCH", `/api/equipment/${e.id}`, { rack_id: null })).statusCode).toBe(200);
  });

  it("a target filter needs both target_type and target_id", async () => {
    expect((await api("GET", "/api/equipment?target_type=system")).statusCode).toBe(400);
    expect((await api("GET", `/api/equipment?target_id=${randomUUID()}`)).statusCode).toBe(400);
  });

  it("deletes, 404s on unknown ids", async () => {
    const r = await room();
    const e = await make(r);
    expect(await ok("DELETE", `/api/equipment/${e.id}`)).toEqual({ deleted: true });
    expect((await api("DELETE", `/api/equipment/${e.id}`)).statusCode).toBe(404);
    expect((await api("POST", `/api/equipment/${e.id}/retire`)).statusCode).toBe(404);
    // Its Activity entries say it is gone, so the app doesn't link to a missing page; a live one isn't.
    const live = await make(r);
    const acts = (await ok("GET", `/api/activity?place_id=${r}`)).entries as {
      target: { id: string; gone?: boolean } | null;
    }[];
    const mine = acts.filter((a) => a.target?.id === e.id);
    expect(mine.length).toBeGreaterThan(0);
    expect(mine.every((a) => a.target?.gone === true)).toBe(true);
    expect(acts.find((a) => a.target?.id === live.id)?.target?.gone).toBeUndefined();
  });

  it("moves to another room: the rack clears and what it served outside the new room is dropped", async () => {
    const r = await room("Grow tent");
    const there = await room("Attic");
    const rk = await ok("POST", "/api/racks", { location_id: r, name: "Shelf" }, 201);
    const mine = await tote(r);
    const e = await make(r, { rack_id: rk.id, serves: [{ type: "system", id: mine.id }] });
    const moved = await ok("PATCH", `/api/equipment/${e.id}`, { location_id: there });
    expect(moved).toMatchObject({ location_id: there, rack_id: null, rack_name: null, serves: [] });
    const acts = (await ok("GET", `/api/activity?place_id=${there}`)).entries as { action: string; data: any }[];
    expect(acts.find((a) => a.action === "equipment.update")!.data.changes).toMatchObject({
      location_id: [r, there],
      rack_id: [rk.id, null],
      serves: true,
    });
    expect(acts.find((a) => a.action === "equipment.update")!.data.moved).toEqual({ from: "Grow tent", to: "Attic" });

    // A rack in the new room may come along; one from another room may not.
    const back = await ok("POST", "/api/racks", { location_id: r, name: "Top" }, 201);
    const withRack = await ok("PATCH", `/api/equipment/${e.id}`, { location_id: r, rack_id: back.id });
    expect(withRack).toMatchObject({ location_id: r, rack_id: back.id });
    const wrongRack = await api("PATCH", `/api/equipment/${e.id}`, { location_id: there, rack_id: back.id });
    expect(wrongRack.statusCode).toBe(400);
    expect((await api("PATCH", `/api/equipment/${e.id}`, { location_id: randomUUID() })).statusCode).toBe(400);
  });

  it("a stale serve stays on an unrelated edit; adding a dead plant is still refused", async () => {
    const r = await room();
    const p = await pot(r);
    const pl = await plant({ type: "site", id: p.sites[0]!.id });
    const e = await make(r, { serves: [{ type: "plant", id: pl.id }] });
    await ok("POST", `/api/plants/${pl.id}/end`, { status: "composted" });
    // The edit form sends what it serves along with every other field.
    const renamed = await ok("PATCH", `/api/equipment/${e.id}`, {
      name: "Renamed",
      serves: [{ type: "plant", id: pl.id }],
    });
    expect(renamed).toMatchObject({ name: "Renamed", serves: [{ id: pl.id }] });
    const p2 = await pot(r);
    const dead = await plant({ type: "site", id: p2.sites[0]!.id });
    await ok("POST", `/api/plants/${dead.id}/end`, { status: "composted" });
    const res = await api("PATCH", `/api/equipment/${e.id}`, {
      serves: [
        { type: "plant", id: pl.id },
        { type: "plant", id: dead.id },
      ],
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.message).toMatch(/living plant/);
  });

  it("a rack moved to another room takes its equipment along; serves outside the new room are dropped", async () => {
    const r = await room();
    const there = await room();
    const rk = await ok("POST", "/api/racks", { location_id: r, name: "Shelf" }, 201);
    const onRack = await tote(r, { rack_id: rk.id });
    const offRack = await tote(r);
    const e = await make(r, {
      rack_id: rk.id,
      serves: [
        { type: "system", id: onRack.id },
        { type: "system", id: offRack.id },
      ],
    });
    // Equipment left in the old room still serving the moved system loses that serve.
    const stays = await make(r, { serves: [{ type: "system", id: onRack.id }] });
    await ok("PATCH", `/api/racks/${rk.id}`, { location_id: there });
    const moved = await ok("GET", `/api/equipment?location_id=${there}`);
    expect(moved).toHaveLength(1);
    expect(moved[0]).toMatchObject({ id: e.id, location_id: there, rack_id: rk.id, serves: [{ id: onRack.id }] });
    const left = await ok("GET", `/api/equipment?location_id=${r}`);
    expect(left.find((x: { id: string }) => x.id === stays.id)).toMatchObject({ serves: [] });
    // Later edits work: the rack is in the equipment's room.
    expect(await ok("PATCH", `/api/equipment/${e.id}`, { name: "Moved light", rack_id: rk.id })).toMatchObject({
      name: "Moved light",
    });
  });

  it("a system, vessel or plant moved to another room loses serves from equipment left behind", async () => {
    const r = await room();
    const there = await room();
    const s = await tote(r);
    const v = await vessel(r);
    const p = await pot(r);
    const pl = await plant({ type: "site", id: p.sites[0]!.id });
    const e = await make(r, {
      serves: [
        { type: "system", id: s.id },
        { type: "vessel", id: v.id },
        { type: "plant", id: pl.id },
      ],
    });
    await ok("PATCH", `/api/systems/${s.id}`, { location_id: there });
    await ok("PATCH", `/api/vessels/${v.id}`, { location_id: there });
    const p2 = await pot(there);
    await ok("POST", `/api/plants/${pl.id}/move`, { target: { type: "site", id: p2.sites[0]!.id } });
    const after = (await ok("GET", `/api/equipment?location_id=${r}`)).find((x: { id: string }) => x.id === e.id);
    expect(after.serves).toEqual([]);
  });

  it("a plant moved inside its room, or taken out of its pot, keeps its picks", async () => {
    const r = await room();
    const p = await pot(r);
    const p2 = await pot(r);
    const pl = await plant({ type: "site", id: p.sites[0]!.id });
    const e = await make(r, { serves: [{ type: "plant", id: pl.id }] });
    const picked = async () =>
      (await ok("GET", `/api/equipment?location_id=${r}`)).find((x: { id: string }) => x.id === e.id).serves;
    await ok("POST", `/api/plants/${pl.id}/move`, { target: { type: "site", id: p2.sites[0]!.id } });
    expect(await picked()).toEqual([expect.objectContaining({ type: "plant", id: pl.id })]);
    await ok("POST", `/api/plants/${pl.id}/move`, { target: null });
    expect(await picked()).toEqual([expect.objectContaining({ type: "plant", id: pl.id })]);
  });

  it("an unknown rack is named as such", async () => {
    const r = await room();
    const res = await api("POST", "/api/equipment", {
      location_id: r,
      kind: "fan",
      name: "Fan",
      rack_id: randomUUID(),
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.message).toBe("No such rack");
    const e = await make(r);
    const patched = await api("PATCH", `/api/equipment/${e.id}`, { rack_id: randomUUID() });
    expect(patched.statusCode).toBe(400);
    expect(patched.json().error.message).toBe("No such rack");
  });

  it("a room with equipment can't be deleted; a rack delete keeps the equipment, rack cleared", async () => {
    const r = await room();
    const rk = await ok("POST", "/api/racks", { location_id: r, name: "Shelf" }, 201);
    const e = await make(r, { rack_id: rk.id });
    await ok("DELETE", `/api/racks/${rk.id}`, undefined, 204);
    const list = await ok("GET", `/api/equipment?location_id=${r}`);
    expect(list[0]).toMatchObject({ id: e.id, rack_id: null, rack_name: null });
    const res = await api("DELETE", `/api/locations/${r}`);
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe("conflict");
    expect(res.json().error.message).toMatch(/equipment/);
  });
});

describe("scope: whole room, areas, beside", () => {
  const addArea = async (location_id: string, name = `Shelf ${randomUUID().slice(0, 4)}`) =>
    (await ok("POST", "/api/areas", { location_id, name }, 201)) as { id: string };
  const latest = async (id: string) =>
    (
      await t.db
        .select()
        .from(equipmentPeriod)
        .where(eq(equipmentPeriod.equipmentId, id))
        .orderBy(asc(equipmentPeriod.startsAt), asc(equipmentPeriod.id))
    ).at(-1)!;

  it("a whole-room fan has empty period serves and shows the room's counts", async () => {
    const r = await room();
    const s = await tote(r);
    await plant({ type: "site", id: s.sites[0]!.id });
    await vessel(r);
    const fan = await make(r, { kind: "fan", whole_room: true });
    expect(fan.whole_room).toBe(true);
    expect(fan.reaches).toEqual({
      whole_room: true,
      counts: { systems: 1, vessels: 1, plants: 1 },
      areas: [],
      items: [],
    });
    expect((await latest(fan.id)).serves).toEqual([]);
    const both = await api("POST", "/api/equipment", {
      location_id: r,
      kind: "fan",
      name: "Fan",
      whole_room: true,
      serves: [{ type: "system", id: s.id }],
    });
    expect(both.statusCode).toBe(400);
    // Sending picks without the flag switches it to picks.
    const picked = await ok("PATCH", `/api/equipment/${fan.id}`, { serves: [{ type: "system", id: s.id }] });
    expect(picked.whole_room).toBe(false);
    expect((await latest(fan.id)).serves).toEqual([{ type: "system", id: s.id }]);
    // And back: whole room clears the picks.
    const back = await ok("PATCH", `/api/equipment/${fan.id}`, { whole_room: true });
    expect([back.whole_room, back.serves]).toEqual([true, []]);
    expect((await latest(fan.id)).serves).toEqual([]);
  });

  it("an area pick must be in the equipment's room; its members show under it", async () => {
    const r = await room();
    const shelf = await addArea(r, "Top shelf");
    const elsewhere = await addArea(await room());
    expect(
      (
        await api("POST", "/api/equipment", {
          location_id: r,
          kind: "light",
          name: "L",
          serves: [{ type: "area", id: elsewhere.id }],
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await api("POST", "/api/equipment", {
          location_id: r,
          kind: "light",
          name: "L",
          serves: [{ type: "area", id: randomUUID() }],
        })
      ).statusCode,
    ).toBe(400);
    const s = await tote(r, { area_id: shelf.id });
    const v = await vessel(r, { area_id: shelf.id });
    const pl = await plant({ type: "vessel", id: v.id });
    const lamp = await make(r, { serves: [{ type: "area", id: shelf.id }], beside: [{ type: "vessel", id: v.id }] });
    expect(lamp.serves).toEqual([{ type: "area", id: shelf.id, name: "Top shelf" }]);
    expect(lamp.beside).toEqual([{ type: "vessel", id: v.id }]);
    expect(lamp.reaches).toMatchObject({
      whole_room: false,
      counts: { systems: 1, vessels: 1, plants: 1 },
      items: [],
      areas: [
        {
          id: shelf.id,
          name: "Top shelf",
          items: [
            { type: "system", id: s.id, name: "Tote", beside: false },
            { type: "vessel", id: v.id, name: "Tray", beside: true },
          ],
        },
      ],
    });
    // A plant inside a reached vessel can be tagged too; a tray it doesn't reach can't.
    const other = await vessel(r);
    expect(
      (await api("PATCH", `/api/equipment/${lamp.id}`, { beside: [{ type: "vessel", id: other.id }] })).statusCode,
    ).toBe(400);
    const tagged = await ok("PATCH", `/api/equipment/${lamp.id}`, { beside: [{ type: "plant", id: pl.id }] });
    expect(tagged.beside).toEqual([{ type: "plant", id: pl.id }]);
    const n = (await t.db.select().from(equipmentPeriod).where(eq(equipmentPeriod.equipmentId, lamp.id))).length;
    // The tray leaves the shelf: the plant's tag is ignored on read, dropped on the next save.
    await ok("PATCH", `/api/vessels/${v.id}`, { area_id: null });
    const read = (await ok("GET", `/api/equipment?location_id=${r}`)).find((x: { id: string }) => x.id === lamp.id);
    expect(read.beside).toEqual([]);
    await ok("PATCH", `/api/equipment/${lamp.id}`, { name: "Renamed" });
    expect(await t.db.select().from(lightBeside).where(eq(lightBeside.equipmentId, lamp.id))).toEqual([]);
    // Beside changes never add a period (the tray leaving did, once).
    expect((await t.db.select().from(equipmentPeriod).where(eq(equipmentPeriod.equipmentId, lamp.id))).length).toBe(
      n + 1,
    );
  });

  it("only lights take beside tags; a kind change away from light clears them", async () => {
    const r = await room();
    const s = await tote(r);
    const fan = await api("POST", "/api/equipment", {
      location_id: r,
      kind: "fan",
      name: "Fan",
      serves: [{ type: "system", id: s.id }],
      beside: [{ type: "system", id: s.id }],
    });
    expect(fan.statusCode).toBe(400);
    const lamp = await make(r, { whole_room: true, beside: [{ type: "system", id: s.id }] });
    expect(lamp.beside).toEqual([{ type: "system", id: s.id }]);
    const n = (await t.db.select().from(equipmentPeriod).where(eq(equipmentPeriod.equipmentId, lamp.id))).length;
    const asFan = await ok("PATCH", `/api/equipment/${lamp.id}`, { kind: "fan" });
    expect(asFan.beside).toEqual([]);
    expect(await t.db.select().from(lightBeside).where(eq(lightBeside.equipmentId, lamp.id))).toEqual([]);
    expect((await t.db.select().from(equipmentPeriod).where(eq(equipmentPeriod.equipmentId, lamp.id))).length).toBe(n);
  });
});
