import { describe, expect, it } from "vitest";
import { vesselGroups } from "../src/pages/propagation/vesselGroups";
import { AREA_ID, AREA2_ID, area, ROOM, vessel } from "./fixtures";

const HALL = { ...ROOM, id: "77777777-7777-4777-8777-777777777777", name: "Hallway" };
const ATTIC = { ...ROOM, id: "88888888-8888-4888-8888-888888888889", name: "Attic" };
const shelf = area({ sort: 1 });
const sill = area({ id: AREA2_ID, name: "Windowsill", kind: "windowsill", sort: 0 });
const v = (id: string, name: string, over: Record<string, unknown> = {}) =>
  vessel({ id, name, ...over }) as unknown as Parameters<typeof vesselGroups>[2][number];

describe("vesselGroups", () => {
  it("runs rooms in their order, then areas by sort, then the no-area run, vessels by name", () => {
    const groups = vesselGroups(
      [ROOM, HALL],
      [shelf, sill],
      [
        v("a", "Zed", { area_id: AREA_ID }),
        v("b", "Bee", { area_id: AREA2_ID }),
        v("c", "Cup"),
        v("d", "Avo", { location_id: HALL.id }),
        v("e", "Ant", { area_id: AREA_ID }),
        v("f", "Abe"),
      ],
    );
    expect(groups.map((g) => [g.room.name, g.area?.name ?? null, g.vessels.map((x) => x.name)])).toEqual([
      ["Spare room", "Windowsill", ["Bee"]],
      ["Spare room", "Grow shelf", ["Ant", "Zed"]],
      ["Spare room", null, ["Abe", "Cup"]],
      ["Hallway", null, ["Avo"]],
    ]);
    expect(new Set(groups.map((g) => g.key)).size).toBe(groups.length);
  });

  it("counts numbers in names: Tray 4 before Tray 10", () => {
    const groups = vesselGroups([ROOM], [], [v("a", "Tray 10"), v("b", "Tray 4"), v("c", "Tray 11")]);
    expect(groups[0]!.vessels.map((x) => x.name)).toEqual(["Tray 4", "Tray 10", "Tray 11"]);
  });

  it("skips rooms and areas with no vessels", () => {
    const groups = vesselGroups([ROOM, HALL, ATTIC], [shelf, sill], [v("a", "Bee", { area_id: AREA2_ID })]);
    expect(groups.map((g) => [g.room.name, g.area?.name ?? null])).toEqual([["Spare room", "Windowsill"]]);
  });

  it("a vessel whose area isn't known falls into its room's no-area run", () => {
    const groups = vesselGroups([ROOM], [], [v("a", "Bee", { area_id: AREA_ID })]);
    expect(groups.map((g) => g.area)).toEqual([null]);
  });
});
