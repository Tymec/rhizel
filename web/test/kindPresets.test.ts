import type { Species } from "@rhizel/shared";
import { SpeciesSchema } from "@rhizel/shared";
import { describe, expect, it } from "vitest";
import { KIND_PICKS, kindFill } from "../src/components/species/kindPresets";
import { problemText } from "../src/components/species/problemText";
import { copyCare, forSave, initialShort, refill, touch } from "../src/components/species/shortDraft";
import { slugify, toDraft, toSpecies } from "../src/components/species/speciesDraft";
import { strings } from "../src/strings";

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

describe("what stops a kind from being saved, in plain words", () => {
  const P = strings.kinds.problems;
  const withWater = (lo: string, hi: string, profile = "default") => {
    const d = { ...initialShort("Kentia palm", "soil") };
    const p = d.profiles[profile]!;
    return {
      ...d,
      profiles: { ...d.profiles, [profile]: { ...p, ranges: { ...p.ranges, water_every_days: [lo, hi] } } },
    } as typeof d;
  };
  const first = (d: ReturnType<typeof withWater>, short = true) => {
    const parsed = toSpecies(d, slugify(d.common));
    expect(parsed.success).toBe(false);
    return problemText(parsed.error!.issues[0]!, d, short);
  };

  it("names the field by its label and says what to change", () => {
    expect(first(withWater("12", "10"))).toBe(P.order(strings.kinds.water));
    expect(first(withWater("7", ""))).toBe(P.both(strings.kinds.water));
    expect(first(withWater("7", "soon"))).toBe(P.numbers(strings.kinds.water));
  });

  it("names the stage for a value under Care per stage, and uses the full form's labels there", () => {
    const where = `${strings.stages.dormant}, ${strings.species.metrics.water_every_days}`;
    expect(first(withWater("40", "30", "dormant"))).toBe(P.order(where));
    const all = `${strings.species.profileFor("default")}, ${strings.species.metrics.water_every_days}`;
    expect(first(withWater("12", "10"), false)).toBe(P.order(all));
  });

  it("covers the name, the stages and feeding", () => {
    const d = initialShort("Kentia palm", "soil");
    expect(first({ ...d, common: "!!!" })).toBe(P.nameLetters);
    expect(first({ ...d, common: "New" })).toBe(P.nameTaken);
    expect(first({ ...d, stages: [] })).toBe(P.stages);
    const def = d.profiles.default!;
    const fed = { ...d, profiles: { ...d.profiles, default: { ...def, fertilize_every_days: "1.5" } } };
    expect(first(fed)).toBe(P.wholeDays(strings.kinds.feed));
  });

  it("never shows a key", () => {
    for (const d of [withWater("12", "10"), withWater("7", ""), withWater("40", "30", "dormant")])
      expect(first(d)).not.toMatch(/profiles|default|water_every_days|›/);
  });
});

describe("what is saved", () => {
  const wet = {
    id: "pothos",
    names: { common: "Pothos" },
    kind: "both",
    stages: ["growing"],
    profiles: { default: { ph: [5.8, 6.5], ec: [0.6, 1.2], water_c: [18, 22], water_every_days: [7, 10] } },
    icon: "foliage",
    harvest: false,
  } as Species;

  it("leaves pH, EC and water temperature out for a kind grown in soil, even when they were copied in", () => {
    const d = copyCare(initialShort("Kentia palm", "soil"), wet);
    expect(d.profiles.default!.ranges.ph).toEqual(["5.8", "6.5"]);
    const sent = toSpecies(forSave(d), "kentia-palm");
    expect(sent.success).toBe(true);
    expect(sent.data!.profiles.default).toEqual({ water_every_days: [7, 10] });
  });

  it("keeps them for a kind grown in water", () => {
    const d = copyCare(initialShort("Kentia palm", "hydro"), wet);
    expect(toSpecies(forSave(d), "kentia-palm").data!.profiles.default).toMatchObject({
      ph: [5.8, 6.5],
      ec: [0.6, 1.2],
      water_c: [18, 22],
    });
  });
});

describe("review fixes to the short draft", () => {
  const fernOf = (profile: Record<string, unknown>) =>
    SpeciesSchema.parse({
      id: "fern",
      names: { common: "Fern" },
      kind: "soil",
      stages: ["growing"],
      profiles: { default: profile },
      icon: "leafy",
      harvest: false,
    }) as Species;

  it("editing the main water does not freeze the dormant water, and the other way round", () => {
    let d = initialShort("Thing", "soil");
    d = touch(
      {
        ...d,
        profiles: {
          ...d.profiles,
          default: { ...d.profiles.default!, ranges: { ...d.profiles.default!.ranges, water_every_days: ["3", "4"] } },
        },
      },
      "water",
    );
    d = refill({ ...d, pick: "succulent" });
    expect(d.profiles.default!.ranges.water_every_days).toEqual(["3", "4"]);
    expect(d.profiles.dormant!.ranges.water_every_days).toEqual(["28", "42"]);
    d = refill({ ...d, pick: "leafy" });
    expect(d.profiles.dormant!.ranges.water_every_days).toEqual(["", ""]);

    let e = initialShort("Thing", "soil");
    e = touch(
      {
        ...e,
        profiles: {
          ...e.profiles,
          dormant: { ...e.profiles.dormant!, ranges: { ...e.profiles.dormant!.ranges, water_every_days: ["9", "9"] } },
        },
      },
      "dormantWater",
    );
    e = refill({ ...e, pick: "succulent" });
    expect(e.profiles.dormant!.ranges.water_every_days).toEqual(["9", "9"]);
    expect(e.profiles.default!.ranges.water_every_days).toEqual(["14", "21"]);
  });

  it("copying care from a soil kind leaves pH and EC to Grows in", () => {
    let d = copyCare(initialShort("Mine", "soil"), fernOf({ water_every_days: [2, 3] }));
    d = refill({ ...d, kind: "hydro" });
    expect(d.profiles.default!.ranges.ph).toEqual(["5.8", "6.5"]);
    expect(d.profiles.default!.ranges.ec[0]).not.toBe("");
  });

  it("keeps recovery days through a copy and a save", () => {
    const from = fernOf({ water_every_days: [2, 3], recovery_days: 21 });
    const d = copyCare(initialShort("Mine", "soil"), from);
    expect(d.profiles.default!.recovery_days).toBe("21");
    const sent = toSpecies(forSave(d), "mine");
    expect(sent.data!.profiles.default!.recovery_days).toBe(21);
    expect(toSpecies(toDraft(from), "fern").data!.profiles.default!.recovery_days).toBe(21);
  });
});
