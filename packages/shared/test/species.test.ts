import { readdirSync, readFileSync } from "node:fs";
import { basename } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { PLANT_ICONS, SpeciesSchema } from "../src/index.js";

const base = {
  id: "test-plant",
  names: { common: "Test plant" },
  kind: "hydro",
  stages: ["seedling"],
  profiles: { seedling: { ph: [5.8, 6.2] } },
};

describe("SpeciesSchema", () => {
  it("accepts a minimal species", () => {
    expect(SpeciesSchema.safeParse(base).success).toBe(true);
  });
  it("rejects profile keys that aren't stages", () => {
    expect(SpeciesSchema.safeParse({ ...base, profiles: { bloom: { ph: [5.8, 6.2] } } }).success).toBe(false);
  });
  it("allows a default profile", () => {
    expect(SpeciesSchema.safeParse({ ...base, profiles: { default: { ec: [0.8, 1.4] } } }).success).toBe(true);
  });
  it("rejects inverted ranges", () => {
    expect(SpeciesSchema.safeParse({ ...base, profiles: { seedling: { ph: [6.3, 5.8] } } }).success).toBe(false);
  });
  it("rejects the reserved id 'new'", () => {
    expect(SpeciesSchema.safeParse({ ...base, id: "new" }).success).toBe(false);
  });
  it("rejects unknown stage names", () => {
    expect(SpeciesSchema.safeParse({ ...base, stages: ["seedling", "sprouting"] }).success).toBe(false);
    expect(SpeciesSchema.safeParse({ ...base, stages: ["rooting", "growing", "dormant"], profiles: {} }).success).toBe(
      true,
    );
  });
  it("rejects empty or duplicate stages", () => {
    expect(SpeciesSchema.safeParse({ ...base, stages: [], profiles: {} }).success).toBe(false);
    expect(SpeciesSchema.safeParse({ ...base, stages: ["seedling", "seedling"] }).success).toBe(false);
  });
  it("rejects ids that aren't slugs", () => {
    expect(SpeciesSchema.safeParse({ ...base, id: "Test Plant" }).success).toBe(false);
  });
});

describe("builtin species files", () => {
  const dir = fileURLToPath(new URL("../../../data/species", import.meta.url));
  const files = readdirSync(dir).filter((f) => f.endsWith(".yaml"));

  it("has the builtins", () => {
    expect(files.sort()).toEqual([
      "aglaonema-commutatum.yaml",
      "aloe-vera.yaml",
      "anthurium-andraeanum.yaml",
      "capsicum-annuum.yaml",
      "capsicum-baccatum.yaml",
      "capsicum-chinense.yaml",
      "chlorophytum-comosum.yaml",
      "citrullus-lanatus.yaml",
      "crassula-ovata.yaml",
      "dracaena-marginata.yaml",
      "dracaena-sanderiana.yaml",
      "dracaena-trifasciata.yaml",
      "dypsis-lutescens.yaml",
      "epipremnum-aureum.yaml",
      "ficus-elastica.yaml",
      "ficus-lyrata.yaml",
      "ficus-microcarpa.yaml",
      "fragaria-vesca.yaml",
      "goeppertia.yaml",
      "hedera-helix.yaml",
      "hoya-carnosa.yaml",
      "maranta-leuconeura.yaml",
      "mixed-planting.yaml",
      "monstera-deliciosa.yaml",
      "nephrolepis-exaltata.yaml",
      "peperomia-obtusifolia.yaml",
      "persea-americana.yaml",
      "phalaenopsis.yaml",
      "philodendron-hederaceum.yaml",
      "schlumbergera.yaml",
      "seedling-generic.yaml",
      "selenicereus-undatus.yaml",
      "solanum-lycopersicum.yaml",
      "spathiphyllum-wallisii.yaml",
      "tradescantia-zebrina.yaml",
      "zamioculcas-zamiifolia.yaml",
    ]);
  });
  it.each(files)("%s parses, id matches the filename, has a common name", (file) => {
    const species = SpeciesSchema.parse(parse(readFileSync(`${dir}/${file}`, "utf8")));
    expect(species.id).toBe(basename(file, ".yaml"));
    expect(species.names.common.length).toBeGreaterThan(0);
  });
});

describe("species icons", () => {
  it("species icon defaults to seedling", () => {
    expect(SpeciesSchema.parse({ ...base, profiles: {} }).icon).toBe("seedling");
    expect(SpeciesSchema.safeParse({ ...base, profiles: {}, icon: "rocket" }).success).toBe(false);
    expect(PLANT_ICONS).toContain("pepper");
  });
});
