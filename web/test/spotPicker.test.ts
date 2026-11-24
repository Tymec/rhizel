import type { Location, PlantView, SystemView, VesselView } from "@hydrocore/shared";
import { describe, expect, it } from "vitest";
import { buildPicker, placeLabel } from "../src/components/spotPicker";
import { plant, ROOM, SYS_ID, system, VESSEL_ID, vessel } from "./fixtures";

const on = (id: string, name: string, key: string, over: Record<string, unknown> = {}) =>
  plant({
    id,
    name,
    placement: {
      type: "site",
      site_id: `s${["R1C1", "R1C2", "R1C3", "R2C1", "R2C2", "R2C3"].indexOf(key)}`,
      site_key: key,
      system_id: SYS_ID,
      system_name: "DWC tote A",
      location_id: ROOM.id,
      since: "2026-09-01T00:00:00Z",
    },
    ...over,
  });

function build(
  plants: unknown[],
  extra: { systems?: unknown[]; vessels?: unknown[]; reserved?: Record<string, string> } = {},
) {
  return buildPicker({
    locations: [ROOM] as Location[],
    systems: (extra.systems ?? [system()]) as SystemView[],
    vessels: (extra.vessels ?? [vessel()]) as VesselView[],
    plants: plants as PlantView[],
    iconOf: () => "pepper",
    current: { type: "site", id: "s0" },
    reserved: extra.reserved,
  });
}

describe("spot picker model", () => {
  it("marks here, taken and free spots", () => {
    const rooms = build([on("a", "Habanero 1", "R1C1"), on("b", "Reaper", "R1C2"), on("c", "Sungold", "R2C1")]);
    const tote = rooms[0]!.containers[0]!;
    expect(tote.spots.map((s) => s.state)).toEqual(["here", "taken", "free", "taken", "free", "free"]);
    expect(tote.spots[1]!.occupant?.name).toBe("Reaper");
    expect(tote.spots[2]!.label).toBe("Row 1 · spot 3");
    expect(tote.summary).toBe("3 free spots");
  });

  it("ended plants free their spot", () => {
    const tote = build([on("b", "Reaper", "R1C2", { status: "dead" })])[0]!.containers[0]!;
    expect(tote.spots[1]!.state).toBe("free");
  });

  it("retired systems and archived vessels are left out", () => {
    const rooms = build([], { systems: [system({ status: "retired" })], vessels: [vessel({ status: "archived" })] });
    expect(rooms[0]!.containers).toEqual([]);
  });

  it("single layouts and vessels need no spot", () => {
    const pot = system({
      id: "pot",
      name: "Pot",
      layout: { type: "single" },
      sites: [{ id: "x1", site_key: "S1", status: "active" }],
    });
    const rooms = build(
      [
        plant({
          id: "a",
          placement: {
            type: "site",
            site_id: "x1",
            site_key: "S1",
            system_id: "pot",
            system_name: "Pot",
            location_id: ROOM.id,
            since: "",
          },
        }),
        plant({
          id: "b",
          placement: {
            type: "site",
            site_id: "x1",
            site_key: "S1",
            system_id: "pot",
            system_name: "Pot",
            location_id: ROOM.id,
            since: "",
          },
        }),
      ],
      { systems: [pot] },
    );
    const [p, v] = rooms[0]!.containers;
    expect(p).toMatchObject({ grid: null, target: { type: "site", id: "x1" }, summary: "2 plants" });
    expect(v).toMatchObject({ kind: "vessel", grid: null, target: { type: "vessel", id: VESSEL_ID } });
  });

  it("summary says full", () => {
    const keys = ["R1C2", "R1C3", "R2C1", "R2C2", "R2C3"];
    expect(build(keys.slice(1).map((k, i) => on(`p${i}`, `P${i}`, k)))[0]!.containers[0]!.summary).toBe("1 free spot");
    expect(build(keys.map((k, i) => on(`p${i}`, `P${i}`, k)))[0]!.containers[0]!.summary).toBe("Full");
  });

  it("reserved spots show the seedling's name", () => {
    const tote = build([], { reserved: { s2: "Hab 9" } })[0]!.containers[0]!;
    expect(tote.spots[2]).toMatchObject({ state: "taken", occupant: { name: "Hab 9" } });
  });

  it("placeLabel names room, system and spot", () => {
    const rooms = build([]);
    expect(placeLabel(rooms, { type: "site", id: "s5" })).toBe("Spare room · DWC tote A · Row 2 · spot 3");
    expect(placeLabel(rooms, { type: "vessel", id: VESSEL_ID })).toBe("Spare room · Cube tray");
    expect(placeLabel(rooms, null)).toBe("Not placed yet");
  });
});
