import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { activity, area, system, vessel } from "../src/db/schema.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";

let t: TestApp;
const { api, ok, room, tote, vessel: tray } = careApi(() => t);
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
