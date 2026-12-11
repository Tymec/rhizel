import type { SystemView, VesselView } from "@rhizel/shared";
import { describe, expect, it } from "vitest";
import { groupRoom } from "../src/pages/room/groups";
import { AREA_ID, AREA2_ID, area, system, vessel } from "./fixtures";

const sys = (over: Record<string, unknown>) => system(over) as unknown as SystemView;
const ves = (over: Record<string, unknown>) => vessel(over) as unknown as VesselView;

describe("groupRoom", () => {
  it("orders areas by sort then name, systems before vessels, and keeps empty areas", () => {
    const sill = area({ id: AREA2_ID, name: "Windowsill", sort: 0 });
    const shelf = area({ id: AREA_ID, name: "Grow shelf", sort: 0 });
    const last = area({ id: "dddddddd-dddd-4ddd-8ddd-ddddddddddd3", name: "Floor", sort: 2 });
    const g = groupRoom(
      [last, sill, shelf],
      [sys({ id: "s1", area_id: AREA_ID })],
      [ves({ id: "v1", area_id: AREA_ID }), ves({ id: "v2", area_id: null })],
    );
    expect(g.areas.map((x) => x.area.name)).toEqual(["Grow shelf", "Windowsill", "Floor"]);
    expect(g.areas[0]?.systems.map((s) => s.id)).toEqual(["s1"]);
    expect(g.areas[0]?.vessels.map((v) => v.id)).toEqual(["v1"]);
    expect(g.areas[1]?.systems).toEqual([]);
    expect(g.loose.vessels.map((v) => v.id)).toEqual(["v2"]);
    expect(g.loose.systems).toEqual([]);
  });

  it("treats a thing whose area is unknown as not in an area", () => {
    const g = groupRoom([area()], [sys({ id: "s1", area_id: "gone" })], []);
    expect(g.loose.systems.map((s) => s.id)).toEqual(["s1"]);
  });
});
