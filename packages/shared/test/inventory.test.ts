import { describe, expect, it } from "vitest";
import { parseInventory } from "../src/index.js";

const blank = { name: "", species: "", cultivar: "", origin: "", where: "", stage: "", since: "", notes: "" };

describe("parseInventory", () => {
  it("reads the build template's markdown table", () => {
    const text = [
      "## 5. Plant inventory",
      "",
      "| Name | Species | Cultivar | Origin | Where | Stage | Since | Notes |",
      "|---|---|---|---|---|---|---|---|",
      "| *e.g. Tomato 1* | *Solanum lycopersicum* | *e.g. a pink beefsteak* | *seed / cutting / division / bought* | *container or propagation vessel* | *germinating / seedling / …* | *date* | |",
      "| Pepper 1 | Capsicum annuum | Kalocsai | seed | Eurobox R1C2 | seedling | 2026-03-01 | Strong one |",
      "| Monstera | monstera | | bought | | | | |",
      "",
      "**Planned / wishlist:** *later*",
    ].join("\n");
    const res = parseInventory(text);
    expect(res.format).toBe("markdown");
    expect(res.errors).toEqual([]);
    expect(res.rows).toEqual([
      {
        line: 6,
        name: "Pepper 1",
        species: "Capsicum annuum",
        cultivar: "Kalocsai",
        origin: "seed",
        where: "Eurobox R1C2",
        stage: "seedling",
        since: "2026-03-01",
        notes: "Strong one",
      },
      { ...blank, line: 7, name: "Monstera", species: "monstera", origin: "bought" },
    ]);
  });

  it("reads CSV with semicolons and quotes", () => {
    const text =
      'name;Species;notes;where\n"Pepper; the big one";capsicum-annuum;"said ""hi""";Tray\n\nBasil;basil;;\n';
    const res = parseInventory(text);
    expect(res.format).toBe("csv");
    expect(res.rows).toEqual([
      { ...blank, line: 2, name: "Pepper; the big one", species: "capsicum-annuum", notes: 'said "hi"', where: "Tray" },
      { ...blank, line: 4, name: "Basil", species: "basil" },
    ]);
  });

  it("reads CSV with commas and tabs", () => {
    expect(parseInventory("Name,Species\nA,b\n").rows).toEqual([{ ...blank, line: 2, name: "A", species: "b" }]);
    expect(parseInventory("Name\tSpecies\nA\tb\n").rows).toEqual([{ ...blank, line: 2, name: "A", species: "b" }]);
  });

  it("reports a missing name or species column", () => {
    expect(parseInventory("Title,Kind\nA,b\n").errors).toEqual([{ line: 1, message: "Missing column: name, species" }]);
  });

  it("reads YAML lists", () => {
    const text =
      "# my plants\n- name: Pepper 1\n  species: Capsicum annuum\n  since: 2026-03-01\n- name: Monstera\n  species: monstera-deliciosa\n  stage: growing\n";
    const res = parseInventory(text);
    expect(res.format).toBe("yaml");
    expect(res.rows).toEqual([
      { ...blank, line: 2, name: "Pepper 1", species: "Capsicum annuum", since: "2026-03-01" },
      { ...blank, line: 5, name: "Monstera", species: "monstera-deliciosa", stage: "growing" },
    ]);
  });

  it("reads YAML under plants:", () => {
    const res = parseInventory("plants:\n  - Name: A\n    Species: b\n");
    expect(res.rows).toEqual([{ ...blank, line: 2, name: "A", species: "b" }]);
  });

  it("reports broken YAML", () => {
    const res = parseInventory("- name: [unclosed\n");
    expect(res.rows).toEqual([]);
    expect(res.errors).toHaveLength(1);
  });
});
