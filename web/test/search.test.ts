import type { Location, PlantView, SystemView, VesselView } from "@rhizel/shared";
import { describe, expect, it } from "vitest";
import { searchAll } from "../src/search";
import { plant, ROOM, system, vessel } from "./fixtures";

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
    expect(searchAll("  ", data([plant()]))).toEqual({ plants: [], places: [], pages: [] });
  });
});
