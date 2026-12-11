import { describe, expect, it } from "vitest";
import { reachText } from "../src/components/gear/reach";
import { AREA_ID, equipment, VESSEL_ID } from "./fixtures";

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
