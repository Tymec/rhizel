import type { AreaView, Location, PlantView, SystemView, VesselView } from "@rhizel/shared";
import { describe, expect, it } from "vitest";
import { searchAll } from "../src/search";
import { area, plant, ROOM, system, vessel } from "./fixtures";

const data = (plants: unknown[]) => ({
  plants: plants as PlantView[],
  locations: [ROOM] as Location[],
  systems: [system(), system({ id: "old", name: "Old tote", status: "retired" })] as SystemView[],
  vessels: [vessel()] as VesselView[],
  speciesName: () => "Habanero",
});

describe("search", () => {
  it("search ignores case and accents", () => {
    const r = searchAll("jalapeno", data([plant({ id: "j", name: "Jalapeño 2" })]));
    expect(r.plants.map((h) => h.title)).toEqual(["Jalapeño 2"]);
    expect(searchAll("SPARE", data([])).places).toEqual([
      { id: ROOM.id, title: "Spare room", sub: "Room", to: `/places/${ROOM.id}` },
    ]);
  });

  it("living plants come first", () => {
    const r = searchAll(
      "hab",
      data([plant({ id: "a", name: "Hab A", status: "dead" }), plant({ id: "b", name: "Hab B" })]),
    );
    expect(r.plants.map((h) => h.title)).toEqual(["Hab B", "Hab A"]);
  });

  it("caps each group at 8", () => {
    expect(
      searchAll("p", data(Array.from({ length: 12 }, (_, i) => plant({ id: `p${i}`, name: `Pepper ${i}` })))).plants,
    ).toHaveLength(8);
  });

  it("matches species, systems and vessels; skips retired", () => {
    const r = searchAll("tote", data([]));
    expect(r.places.map((h) => h.title)).toEqual(["DWC tote A"]);
    expect(searchAll("cube", data([])).places[0]).toMatchObject({
      title: "Cube tray",
      to: "/vessels/55555555-5555-4555-8555-555555555555",
    });
    expect(searchAll("habanero", data([plant()])).plants[0]!.sub).toBe("Habanero · DWC tote A");
  });

  it("finds the Activity page by name", () => {
    expect(searchAll("hist", data([plant()])).pages).toEqual([expect.objectContaining({ to: "/activity" })]);
  });

  it("finds the Gallery page by its words", () => {
    expect(searchAll("pho", data([plant()])).pages).toEqual([expect.objectContaining({ to: "/gallery" })]);
  });

  it("blank query finds nothing", () => {
    expect(searchAll("  ", data([plant()]))).toEqual({ plants: [], places: [], guides: [], pages: [] });
  });
});

describe("search by other names", () => {
  it("search finds a plant through an other name and says also called", () => {
    const r = searchAll("rosie", data([plant({ id: "r", name: "Chili 1", aliases: ["Rosie"] })]));
    expect(r.plants).toEqual([expect.objectContaining({ title: "Chili 1", also: "Rosie" })]);
  });

  it("search shows no also called when the name itself matched", () => {
    const r = searchAll("chili", data([plant({ id: "r", name: "Chili 1", aliases: ["Chili queen"] })]));
    expect(r.plants).toHaveLength(1);
    expect(r.plants[0]).not.toHaveProperty("also");
  });

  it("search finds a room, system and vessel through an other name", () => {
    const d = {
      ...data([]),
      locations: [{ ...ROOM, aliases: ["Cellar"] }] as Location[],
      systems: [system({ aliases: ["Big tub"] })] as SystemView[],
      vessels: [vessel({ aliases: ["Seed nursery"] })] as VesselView[],
    };
    expect(searchAll("cellar", d).places).toEqual([expect.objectContaining({ title: ROOM.name, also: "Cellar" })]);
    expect(searchAll("tub", d).places).toEqual([expect.objectContaining({ title: "DWC tote A", also: "Big tub" })]);
    expect(searchAll("nurs", d).places).toEqual([
      expect.objectContaining({ title: "Cube tray", also: "Seed nursery" }),
    ]);
  });

  it("search matches other names ignoring case and accents", () => {
    const r = searchAll("JALAPENO", data([plant({ id: "r", name: "Chili 1", aliases: ["Jalapeño"] })]));
    expect(r.plants[0]!.also).toBe("Jalapeño");
  });

  it("search finds an area by its name or an other name, linking to it in its room", () => {
    const withAreas = { ...data([]), areas: [area({ aliases: ["Top rack"] })] as AreaView[] };
    expect(searchAll("grow sh", withAreas).places).toEqual([
      expect.objectContaining({ title: "Grow shelf", sub: "Area · Spare room", to: expect.stringContaining("#area-") }),
    ]);
    expect(searchAll("top rack", withAreas).places[0]).toMatchObject({ title: "Grow shelf", also: "Top rack" });
  });

  it("search finds a tray or system through an other name", () => {
    const r = searchAll("nursery", {
      ...data([]),
      vessels: [vessel({ aliases: ["Nursery"] })] as VesselView[],
    });
    expect(r.places).toEqual([expect.objectContaining({ title: "Cube tray", also: "Nursery" })]);
  });
});
