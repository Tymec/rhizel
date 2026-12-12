import type { Species } from "@rhizel/shared";
import { SpeciesSchema } from "@rhizel/shared";
import { describe, expect, it } from "vitest";
import { KIND_PICKS, kindFill } from "../src/components/species/kindPresets";
import { copyCare, initialShort, refill, touch } from "../src/components/species/shortDraft";
import { slugify, toSpecies } from "../src/components/species/speciesDraft";

describe("kind presets", () => {
  it("fills the values of the mockup's table", () => {
    expect(kindFill("leafy", "soil")).toMatchObject({
      icon: "foliage",
      water: ["7", "10"],
      light: "bright_indirect",
      feed: "28",
      stages: ["rooting", "growing", "dormant"],
      harvest: false,
      dormantWater: ["", ""],
    });
    expect(kindFill("succulent", "soil")).toMatchObject({
      icon: "cactus",
      water: ["14", "21"],
      dormantWater: ["28", "42"],
      light: "direct",
      feed: "60",
    });
    expect(kindFill("flowering", "soil")).toMatchObject({ icon: "flower", feed: "21", water: ["7", "10"] });
    expect(kindFill("food", "soil")).toMatchObject({
      icon: "herb",
      water: ["3", "5"],
      feed: "14",
      harvest: true,
      stages: ["seedling", "vegetative", "flowering", "fruiting"],
    });
  });

  it("gives pH and EC only to a plant grown in water or both", () => {
    expect(kindFill("leafy", "soil")).toMatchObject({ ph: ["", ""], ec: ["", ""] });
    expect(kindFill("leafy", "hydro")).toMatchObject({ ph: ["5.8", "6.5"], ec: ["0.6", "1.2"] });
    expect(kindFill("leafy", "both")).toMatchObject({ ph: ["5.8", "6.5"], ec: ["0.6", "1.2"] });
    expect(kindFill("food", "hydro").ec).toEqual(["1", "1.8"]);
  });

  it("every pick makes a valid kind", () => {
    for (const pick of KIND_PICKS) {
      const d = refill({ ...initialShort("Thing", "hydro"), pick });
      expect(toSpecies(d, slugify(d.common)).success).toBe(true);
    }
  });
});

describe("short draft", () => {
  it("starts as Leafy, in the place given", () => {
    const d = initialShort("Kentia palm", "hydro");
    expect(d.pick).toBe("leafy");
    expect(d.kind).toBe("hydro");
    expect(d.profiles.default!.ranges.water_every_days).toEqual(["7", "10"]);
  });

  it("changing the pick refills only what the grower hasn't touched", () => {
    let d = initialShort("Thing", "soil");
    d = touch(
      { ...d, profiles: { ...d.profiles, default: { ...d.profiles.default!, fertilize_every_days: "5" } } },
      "feed",
    );
    d = refill({ ...d, pick: "succulent" });
    expect(d.profiles.default!.fertilize_every_days).toBe("5");
    expect(d.profiles.default!.ranges.water_every_days).toEqual(["14", "21"]);
    expect(d.profiles.dormant!.ranges.water_every_days).toEqual(["28", "42"]);
    expect(d.icon).toBe("cactus");
    d = refill({ ...d, pick: "leafy" });
    expect(d.profiles.dormant!.ranges.water_every_days).toEqual(["", ""]);
  });

  it("switching Grows in refills pH and EC", () => {
    let d = initialShort("Thing", "soil");
    d = refill({ ...d, kind: "hydro" });
    expect(d.profiles.default!.ranges.ph).toEqual(["5.8", "6.5"]);
    d = refill({ ...d, kind: "soil" });
    expect(d.profiles.default!.ranges.ph).toEqual(["", ""]);
  });

  it("copying care takes the other kind's values and keeps them on a later pick", () => {
    const from = SpeciesSchema.parse({
      id: "fern",
      names: { common: "Fern", latin: "Nephrolepis" },
      kind: "soil",
      stages: ["growing"],
      profiles: { default: { water_every_days: [2, 3], fertilize_every_days: 30 } },
      icon: "leafy",
      harvest: false,
    }) as Species;
    let d = copyCare(initialShort("Mine", "soil"), from);
    expect(d.common).toBe("Mine");
    expect(d.latin).toBe("");
    expect(d.icon).toBe("leafy");
    expect(d.profiles.default!.ranges.water_every_days).toEqual(["2", "3"]);
    d = refill({ ...d, pick: "food" });
    expect(d.profiles.default!.ranges.water_every_days).toEqual(["2", "3"]);
    expect(d.stages).toEqual(["growing"]);
  });
});
