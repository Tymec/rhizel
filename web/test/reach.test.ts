import type { PlantView, SystemView, VesselView } from "@rhizel/shared";
import { describe, expect, it } from "vitest";
import { cleanServes, coveredKeys, reachedKeys, reachText, roomThings } from "../src/components/gear/reach";
import { AREA_ID, area, equipment, plant, ROOM, SYS_ID, system, VESSEL_ID, vessel } from "./fixtures";

describe("reachText", () => {
  it("says Whole room for a device that reaches the room", () => {
    expect(reachText(equipment({ whole_room: true }))).toBe("Whole room");
  });

  it("lists the stored picks in order, areas and things alike", () => {
    const e = equipment({
      serves: [
        { type: "area", id: AREA_ID, name: "Grow shelf" },
        { type: "vessel", id: VESSEL_ID, name: "Cube tray" },
      ],
    });
    expect(reachText(e)).toBe("Grow shelf, Cube tray");
  });

  it("says so when it reaches nothing yet", () => {
    expect(reachText(equipment())).toBe("Reaches nothing yet");
    expect(reachText(equipment({ kind: "camera" }))).toBe("Sees nothing yet");
  });

  it("copes with a pre-areas record from a phone's saved cache (no beside, reaches or whole_room)", () => {
    const { beside: _b, reaches: _r, whole_room: _w, ...old } = equipment({ serves: [] });
    expect(reachText(old as never)).toBe("Reaches nothing yet");
    expect(reachText({ ...old, serves: [{ type: "vessel", id: VESSEL_ID, name: "Cube tray" }] } as never)).toBe(
      "Cube tray",
    );
  });

  it("appends how many it sits beside", () => {
    const e = equipment({
      serves: [{ type: "area", id: AREA_ID, name: "Grow shelf" }],
      beside: [{ type: "vessel", id: VESSEL_ID }],
    });
    expect(reachText(e)).toBe("Grow shelf · 1 beside");
    expect(reachText(equipment({ whole_room: true, beside: [{ type: "vessel", id: VESSEL_ID }] }))).toBe(
      "Whole room · 1 beside",
    );
  });
});

const LOOSE_ID = "99999999-9999-4999-8999-999999999999";
const sprout = plant({
  id: "44444444-4444-4444-8444-444444444441",
  name: "Basil",
  placement: {
    type: "vessel",
    vessel_id: VESSEL_ID,
    vessel_name: "Cube tray",
    location_id: ROOM.id,
    area_id: AREA_ID,
    area_name: "Grow shelf",
    since: "2026-11-01",
  },
});
// The room: Grow shelf holds the DWC tote and the cube tray (with Basil in it); a loose jar stands outside any area.
const things = roomThings(
  [area()],
  [system({ area_id: AREA_ID, area_name: "Grow shelf" })] as SystemView[],
  [vessel({ area_id: AREA_ID, area_name: "Grow shelf" }), vessel({ id: LOOSE_ID, name: "Jar" })] as VesselView[],
  [sprout] as unknown as PlantView[],
  ROOM.id,
);
const keys = {
  area: `area:${AREA_ID}`,
  tote: `system:${SYS_ID}`,
  tray: `vessel:${VESSEL_ID}`,
  jar: `vessel:${LOOSE_ID}`,
  basil: `plant:${sprout.id}`,
};

describe("reach of a picked set", () => {
  it("a ticked area covers its systems and vessels, and the plants inside them", () => {
    const covered = coveredKeys({ wholeRoom: false, serves: [keys.area] }, things);
    expect([...covered].sort()).toEqual([keys.basil, keys.tote, keys.tray].sort());
  });

  it("a ticked vessel covers the plants inside it", () => {
    expect([...coveredKeys({ wholeRoom: false, serves: [keys.jar] }, things)]).toEqual([]);
    expect([...coveredKeys({ wholeRoom: false, serves: [keys.tray] }, things)]).toEqual([keys.basil]);
  });

  it("reached: picks, what the areas cover and plants inside anything reached", () => {
    const reached = reachedKeys({ wholeRoom: false, serves: [keys.area, keys.jar] }, things);
    expect([...reached].sort()).toEqual([keys.basil, keys.jar, keys.tote, keys.tray].sort());
    expect([...reachedKeys({ wholeRoom: false, serves: [] }, things)]).toEqual([]);
  });

  it("reached: the whole room reaches everything live", () => {
    expect(reachedKeys({ wholeRoom: true, serves: [] }, things).size).toBe(4);
  });

  it("clean: a plant pick the picks already cover is dropped, the rest stays in tick order", () => {
    expect(cleanServes({ wholeRoom: false, serves: [keys.jar, keys.basil, keys.area] }, things)).toEqual([
      keys.jar,
      keys.area,
    ]);
    expect(cleanServes({ wholeRoom: false, serves: [keys.basil, keys.jar] }, things)).toEqual([keys.basil, keys.jar]);
  });
});
