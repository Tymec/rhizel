import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { equipmentServes } from "../src/db/schema.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";

let t: TestApp;
const { api, ok, room, tote, plant, vessel } = careApi(() => t);
beforeAll(async () => {
  t = await makeTestApp({ species: true });
});
afterAll(() => t?.close());

const make = (location_id: string, extra: object = {}) =>
  ok(
    "POST",
    "/api/equipment",
    { location_id, kind: "light", name: "Lamp", watts: 45, hours_per_day: 16, ...extra },
    201,
  );
const affects = (type: string, id: string) => ok("GET", `/api/affects?type=${type}&id=${id}`);
const short = (list: { equipment: { name: string }; via: string; via_name: string; position?: string }[]) =>
  list.map((a) => [a.equipment.name, a.via, a.via_name, a.position ?? null]);

describe("what affects it", () => {
  it("a whole-room fan affects a plant, its tote and a tray, through the room", async () => {
    const r = await room("Grow room");
    const s = await tote(r);
    const p = await plant({ type: "site", id: s.sites[0]!.id });
    const v = await vessel(r);
    await make(r, { kind: "fan", name: "Fan", whole_room: true });
    for (const [type, id] of [
      ["plant", p.id],
      ["system", s.id],
      ["vessel", v.id],
    ] as const)
      expect(short(await affects(type, id))).toEqual([["Fan", "room", "Grow room", null]]);
    // A fan in another room never shows.
    expect(short(await affects("vessel", (await vessel(await room())).id))).toEqual([]);
  });

  it("the most specific way wins, and retired equipment never shows", async () => {
    const r = await room();
    const shelf = (await ok("POST", "/api/areas", { location_id: r, name: "Top shelf" }, 201)) as { id: string };
    const v = await vessel(r, { area_id: shelf.id, name: "Tray A" });
    const p = await plant({ type: "vessel", id: v.id }, { name: "Basil" });
    await make(r, { name: "Area lamp", serves: [{ type: "area", id: shelf.id }] });
    await make(r, {
      name: "Both lamp",
      serves: [
        { type: "area", id: shelf.id },
        { type: "plant", id: p.id },
      ],
    });
    await make(r, { name: "Tray lamp", serves: [{ type: "vessel", id: v.id }] });
    const old = await make(r, { name: "Old lamp", serves: [{ type: "vessel", id: v.id }] });
    await ok("POST", `/api/equipment/${old.id}/retire`, {});
    expect(short(await affects("plant", p.id))).toEqual([
      ["Area lamp", "area", "Top shelf", "under"],
      // The plant pick inside the picked area is dropped when saved, so it counts once, through the area.
      ["Both lamp", "area", "Top shelf", "under"],
      ["Tray lamp", "vessel", "Tray A", "under"],
    ]);
    expect(short(await affects("vessel", v.id)).map((x) => x[0])).toEqual(["Area lamp", "Both lamp", "Tray lamp"]);
    // The filter on the equipment list matches.
    const listed = await ok("GET", `/api/equipment?target_type=plant&target_id=${p.id}`);
    expect(listed.map((e: { name: string }) => e.name)).toEqual(["Area lamp", "Both lamp", "Tray lamp"]);
    expect(await ok("GET", `/api/equipment?target_type=plant&target_id=${randomUUID()}`)).toEqual([]);
  });

  it("a plant's own beside tag beats its tray's; a batch answers for its vessel", async () => {
    const r = await room();
    const v = await vessel(r);
    const p = await plant({ type: "vessel", id: v.id });
    const lamp = await make(r, { serves: [{ type: "vessel", id: v.id }], beside: [{ type: "vessel", id: v.id }] });
    expect(short(await affects("plant", p.id))[0]![3]).toBe("beside");
    expect(short(await affects("vessel", v.id))[0]![3]).toBe("beside");
    const other = await plant({ type: "vessel", id: v.id }, { name: "Other" });
    await ok("PATCH", `/api/equipment/${lamp.id}`, { beside: [{ type: "plant", id: other.id }] });
    expect(short(await affects("plant", p.id))[0]![3]).toBe("under");
    expect(short(await affects("plant", other.id))[0]![3]).toBe("beside");
    const packet = await ok(
      "POST",
      "/api/packets",
      { species_id: "capsicum-annuum", count_kind: "exact", count: 20 },
      201,
    );
    const batch = await ok("POST", "/api/seed-batches", { vessel_id: v.id, packet_id: packet.id, sown_count: 4 }, 201);
    expect(short(await affects("batch", batch.id))).toEqual(short(await affects("vessel", v.id)));
  });

  it("a tray's beside tag stops counting for its plant once the light no longer reaches the tray", async () => {
    const r = await room();
    const shelf = (await ok("POST", "/api/areas", { location_id: r, name: "Shelf" }, 201)) as { id: string };
    const v = await vessel(r, { area_id: shelf.id });
    const p = await plant({ type: "vessel", id: v.id });
    const lamp = await make(r, { serves: [{ type: "area", id: shelf.id }], beside: [{ type: "vessel", id: v.id }] });
    // A plant pick inside the area can't be saved through the API any more, but an older one may be stored.
    await t.db.insert(equipmentServes).values({ equipmentId: lamp.id, targetType: "plant", targetId: p.id });
    expect(short(await affects("plant", p.id))[0]!.slice(1)).toEqual(["plant", "Pepper", "beside"]);
    // The tray leaves the shelf: the lamp still reaches the picked plant, but not the tray its tag is on.
    await ok("POST", "/api/areas/move", { area_id: null, items: [{ type: "vessel", id: v.id }] });
    expect(short(await affects("plant", p.id))[0]![3]).toBe("under");
    const listed = (await ok("GET", `/api/equipment?location_id=${r}`)) as { id: string; beside: unknown[] }[];
    expect(listed.find((e) => e.id === lamp.id)!.beside).toEqual([]);
  });

  it("nothing affects an ended plant, a retired system or an archived vessel; unknown ids are 404", async () => {
    const r = await room();
    await make(r, { kind: "fan", name: "Fan", whole_room: true });
    const s = await tote(r);
    await ok("POST", `/api/systems/${s.id}/retire`, {});
    expect(await affects("system", s.id)).toEqual([]);
    const v = await vessel(r);
    await ok("PATCH", `/api/vessels/${v.id}`, { status: "archived" });
    expect(await affects("vessel", v.id)).toEqual([]);
    const p = await plant(null);
    expect(await affects("plant", p.id)).toEqual([]);
    expect((await api("GET", `/api/affects?type=plant&id=${randomUUID()}`)).statusCode).toBe(404);
    expect((await api("GET", `/api/affects?type=area&id=${randomUUID()}`)).statusCode).toBe(400);
  });
});
