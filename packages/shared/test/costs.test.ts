import { describe, expect, it } from "vitest";
import {
  BADGE_LINES,
  BADGE_TIERS,
  badgeLine,
  badgePct,
  badgeTier,
  badgeTimes,
  CostRangeQuery,
  CustomRangeError,
  currencyForLocale,
  formatMinor,
  LOCALE_CURRENCIES,
  lineKind,
  MarketPriceInputSchema,
  PriceInputSchema,
  PurchaseLineInputSchema,
  PurchasePatchSchema,
  rangeFor,
  SplitError,
  speciesHarvestable,
  splitShares,
} from "../src/costs.js";
import { CURRENCIES, currencyOptions, isCurrency, POPULAR_CURRENCIES } from "../src/currencies.js";
import { containerWord } from "../src/gear.js";
import { SettingsPatchSchema, SettingsSchema } from "../src/settings.js";

const id = "7b0f3a52-4c1e-4b8e-9a52-0d8f1f6a2c11";

describe("splitShares", () => {
  it("splits evenly by largest remainder, ties by index", () => {
    expect(splitShares(10000, "even", [0, 0, 0])).toEqual([3334, 3333, 3333]);
  });
  it("splits by ratio", () => {
    expect(splitShares(5400, "ratio", [2, 1, 1])).toEqual([2700, 1350, 1350]);
  });
  it("percent sums to the total exactly", () => {
    const r = splitShares(999, "percent", [50, 30, 20]);
    expect(r.reduce((a, b) => a + b, 0)).toBe(999);
  });
  it("refuses percent not totalling 100", () => {
    expect(() => splitShares(1000, "percent", [50, 30])).toThrow(SplitError);
    expect(() => splitShares(1000, "percent", [50, 30])).toThrow(expect.objectContaining({ kind: "percent" }));
  });
  it("refuses a negative or fractional total", () => {
    expect(() => splitShares(-1, "even", [0, 0])).toThrow(SplitError);
    expect(() => splitShares(10.5, "even", [0, 0])).toThrow(SplitError);
  });
  it("refuses all-zero weights", () => {
    expect(() => splitShares(1000, "ratio", [0, 0])).toThrow(expect.objectContaining({ kind: "ratio" }));
  });
  it("refuses negative and fractional amounts", () => {
    expect(() => splitShares(100, "amount", [150, -50])).toThrow(expect.objectContaining({ kind: "amounts" }));
    expect(() => splitShares(100, "amount", [50.5, 49.5])).toThrow(expect.objectContaining({ kind: "amounts" }));
    expect(() => splitShares(100, "ratio", [3, -1])).toThrow(SplitError);
  });
  it("hands remainders of 2 or more to the earliest targets", () => {
    expect(splitShares(10002, "even", [0, 0, 0, 0])).toEqual([2501, 2501, 2500, 2500]);
  });
  it("sums exactly with fractional weights", () => {
    const r = splitShares(1001, "ratio", [1.1, 2.2, 3.3]);
    expect(r.reduce((a, b) => a + b, 0)).toBe(1001);
    for (const total of [1, 7, 999, 123457]) {
      expect(splitShares(total, "ratio", [0.1, 0.2, 0.7, 1 / 3]).reduce((a, b) => a + b, 0)).toBe(total);
    }
  });
  it("refuses amounts not totalling the line", () => {
    try {
      splitShares(400, "amount", [100, 200]);
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(SplitError);
      expect((e as SplitError).kind).toBe("amounts");
    }
  });
  it("takes amounts as-is when they add up", () => {
    expect(splitShares(300, "amount", [100, 200])).toEqual([100, 200]);
  });
});

describe("rangeFor", () => {
  it("covers the presets", () => {
    expect(rangeFor("last_month", "2026-11-26")).toEqual({ from: "2026-10-01", to: "2026-10-31" });
    expect(rangeFor("this_month", "2026-11-26")).toEqual({ from: "2026-11-01", to: "2026-11-26" });
    expect(rangeFor("last_3_months", "2026-11-26")).toEqual({ from: "2026-09-01", to: "2026-11-26" });
    expect(rangeFor("last_12_months", "2026-11-26")).toEqual({ from: "2025-12-01", to: "2026-11-26" });
    expect(rangeFor("this_year", "2026-11-26")).toEqual({ from: "2026-01-01", to: "2026-11-26" });
    expect(rangeFor("all", "2026-11-26")).toEqual({ from: null, to: "2026-11-26" });
    expect(rangeFor("custom", "2026-11-26", { from: "2026-02-01", to: "2026-02-10" })).toEqual({
      from: "2026-02-01",
      to: "2026-02-10",
    });
  });
  it("throws a typed error for custom without a range", () => {
    expect(() => rangeFor("custom", "2026-11-26")).toThrow(CustomRangeError);
    expect(() => rangeFor("custom", "2026-11-26")).toThrow(expect.objectContaining({ code: "custom_range" }));
  });
  it("crosses year boundaries", () => {
    expect(rangeFor("last_month", "2026-01-15")).toEqual({ from: "2025-12-01", to: "2025-12-31" });
    expect(rangeFor("last_3_months", "2026-02-10")).toEqual({ from: "2025-12-01", to: "2026-02-10" });
    expect(rangeFor("last_month", "2026-03-05")).toEqual({ from: "2026-02-01", to: "2026-02-28" });
  });
});

describe("badgeTier", () => {
  it("picks the tier", () => {
    expect(badgeTier(1633, 720, true)).toBe("behind");
    expect(badgeTier(1000, 3000, true)).toBe("landlord");
    expect(badgeTier(7400, 0, false)).toBe("good_looks");
    expect(badgeTier(0, 0, true)).toBeNull();
    expect(badgeTier(1000, 0, true)).toBe("freeloader");
    expect(badgeTier(1000, 700, true)).toBe("almost");
    expect(badgeTier(1000, 1500, true)).toBe("pays");
  });
});

describe("badge numbers", () => {
  it("never shows 0 % on a tier above freeloader, nor rounds up past a bound", () => {
    expect(badgeTier(1000, 4, true)).toBe("behind");
    expect(badgePct("behind", 0.004)).toBe(1);
    expect(badgeTier(1000, 996, true)).toBe("almost");
    expect(badgePct("almost", 0.996)).toBe(99);
    expect(badgeTier(1000, 2960, true)).toBe("pays");
    expect(badgePct("pays", 2.96)).toBe(296);
    expect(badgeTimes(2.96)).toBe(2.9);
    expect(badgePct("almost", 0.29)).toBe(29);
    expect(badgePct("freeloader", 0)).toBe(0);
    expect(badgePct("good_looks", 0)).toBe(0);
  });

  it("knows which species give a crop", () => {
    expect(speciesHarvestable({ stages: ["seedling", "fruiting"], icon: "cactus" })).toBe(true);
    expect(speciesHarvestable({ stages: ["growing"], icon: "herb" })).toBe(true);
    expect(speciesHarvestable({ stages: ["growing"], icon: "foliage" })).toBe(false);
  });
});

describe("containerWord", () => {
  it("goes by the product's role first, then its unit", () => {
    expect(containerWord("medium", "l")).toBe("bag");
    expect(containerWord("nutrient", "g")).toBe("bottle");
    expect(containerWord("pest", "pcs")).toBe("bottle");
    expect(containerWord("other", "pcs")).toBe("pack");
    expect(containerWord("other", "kg")).toBe("bag");
    expect(containerWord("other", "ml")).toBe("bottle");
  });
});

describe("badge lines", () => {
  it("has 2-4 lines per tier and picks stably", () => {
    for (const t of BADGE_TIERS) {
      expect(BADGE_LINES[t].length).toBeGreaterThanOrEqual(2);
      expect(BADGE_LINES[t].length).toBeLessThanOrEqual(4);
    }
    const a = badgeLine("freeloader", id, { name: "Basil" });
    expect(a).toBe(badgeLine("freeloader", id, { name: "Basil" }));
    expect(a).toContain("Basil");
    expect(a).not.toContain("{");
    expect(badgeLine("behind", id, { name: "Basil", owed: "16,33 zł" })).not.toContain("{");
  });
});

describe("formatMinor", () => {
  it("writes hundredths, and keeps them for a currency with no decimals", () => {
    expect(formatMinor(18640, "PLN", "pl-PL")).toMatch(/^186,40\s?zł$/);
    expect(formatMinor(1050, "JPY", "en-US")).toBe("¥10.5");
    expect(formatMinor(100000, "JPY", "en-US")).toBe("¥1,000");
  });
});

describe("CURRENCIES", () => {
  it("is ISO-shaped, unique and sorted, with no metals, funds, test or withdrawn codes", () => {
    expect(CURRENCIES.every((c) => /^[A-Z]{3}$/.test(c))).toBe(true);
    expect(new Set(CURRENCIES).size).toBe(CURRENCIES.length);
    expect([...CURRENCIES]).toEqual([...CURRENCIES].sort());
    for (const gone of [
      "XAU",
      "XAG",
      "XPT",
      "XPD",
      "XDR",
      "XTS",
      "XXX",
      "XSU",
      "XUA",
      "CLF",
      "MXV",
      "USN",
      "PLZ",
      "HRK",
      "BGN",
      "ANG",
      "SLL",
      "ZWL",
      "CUC",
      "VEF",
      "BTC",
    ])
      expect(isCurrency(gone), gone).toBe(false);
  });

  it("holds every currency a locale can default to", () => {
    for (const c of LOCALE_CURRENCIES) expect(isCurrency(c), c).toBe(true);
    for (const l of [
      "pl-PL",
      "en-GB",
      "en-US",
      "cs",
      "sv-SE",
      "nb-NO",
      "da-DK",
      "de-CH",
      "uk-UA",
      "en-CA",
      "en-AU",
      "ja-JP",
      "de-DE",
      "xx",
    ])
      expect(isCurrency(currencyForLocale(l)), l).toBe(true);
  });

  it("currencyOptions: popular first, then A-Z; a saved code off the list stays first", () => {
    const all = currencyOptions("PLN");
    expect(all.slice(0, POPULAR_CURRENCIES.length)).toEqual([...POPULAR_CURRENCIES]);
    expect(all).toHaveLength(CURRENCIES.length);
    expect(currencyOptions("PLZ")[0]).toBe("PLZ");
    expect(currencyOptions(null)).toEqual(all);
  });

  it("settings changes accept only listed currencies (null clears)", () => {
    expect(SettingsPatchSchema.safeParse({ currency: "PLN" }).success).toBe(true);
    expect(SettingsPatchSchema.safeParse({ currency: null }).success).toBe(true);
    expect(SettingsPatchSchema.safeParse({}).success).toBe(true);
    expect(SettingsPatchSchema.safeParse({ currency: "XPD" }).success).toBe(false);
    expect(SettingsSchema.shape.currency.safeParse("PLZ").success).toBe(true);
  });
});

describe("currencyForLocale", () => {
  it("maps regions", () => {
    expect(currencyForLocale("pl-PL")).toBe("PLN");
    expect(currencyForLocale("de")).toBe("EUR");
    expect(currencyForLocale("en-GB")).toBe("GBP");
    expect(currencyForLocale("en-US")).toBe("USD");
    expect(currencyForLocale("xx-ZZ")).toBe("EUR");
    expect(currencyForLocale("pl_PL")).toBe("PLN");
    expect(currencyForLocale("bg-BG")).toBe("EUR");
  });
});

describe("lineKind", () => {
  it("maps links to kinds", () => {
    expect(lineKind("packet")).toBe("plants_seeds");
    expect(lineKind("plant")).toBe("plants_seeds");
    expect(lineKind("product")).toBe("shelf");
    expect(lineKind("equipment")).toBe("equipment");
    expect(lineKind(null)).toBe("other");
  });
});

describe("PurchaseLineInputSchema", () => {
  it("refuses a line with both link and split", () => {
    const r = PurchaseLineInputSchema.safeParse({
      what: "Soil",
      amount_minor: 1000,
      link: { type: "product", id },
      split: { mode: "even", targets: [{ type: "plant", id }] },
    });
    expect(r.success).toBe(false);
  });
  it("defaults quantity to 1", () => {
    expect(PurchaseLineInputSchema.parse({ what: "Soil", amount_minor: 1000 }).quantity).toBe(1);
  });
});

describe("MarketPriceInputSchema", () => {
  it("needs a per-kg or per-piece price", () => {
    expect(MarketPriceInputSchema.safeParse({ from_on: "2026-01-01" }).success).toBe(false);
    expect(MarketPriceInputSchema.safeParse({ from_on: "2026-01-01", per_kg: null, per_piece: null }).success).toBe(
      false,
    );
    expect(MarketPriceInputSchema.safeParse({ from_on: "2026-01-01", per_kg: 12 }).success).toBe(true);
    expect(MarketPriceInputSchema.safeParse({ from_on: "2026-01-01", per_piece: 2.5 }).success).toBe(true);
  });
});

describe("PurchasePatchSchema", () => {
  it("is every field optional", () => {
    expect(PurchasePatchSchema.safeParse({}).success).toBe(true);
    expect(PurchasePatchSchema.safeParse({ shop: "Garden centre" }).success).toBe(true);
    expect(PurchasePatchSchema.safeParse({ lines: [] }).success).toBe(false);
  });

  it("a kept line may leave fields out (no quantity default); a new one needs what and amount", () => {
    const kept = PurchasePatchSchema.parse({ lines: [{ id, amount_minor: 100 }] });
    expect(kept.lines![0]).toEqual({ id, amount_minor: 100 });
    expect(PurchasePatchSchema.safeParse({ lines: [{ what: "Pots" }] }).success).toBe(false);
    expect(PurchasePatchSchema.safeParse({ lines: [{ what: "Pots", amount_minor: 100 }] }).success).toBe(true);
  });

  it("caps split weights and prices", () => {
    const line = (typed: number) => ({
      what: "Pots",
      amount_minor: 100,
      split: { mode: "ratio", targets: [{ type: "plant", id, typed }] },
    });
    expect(PurchaseLineInputSchema.safeParse(line(1e9)).success).toBe(true);
    expect(PurchaseLineInputSchema.safeParse(line(1e9 + 1)).success).toBe(false);
    expect(PriceInputSchema.safeParse({ amount_minor: 100_000_001 }).success).toBe(false);
  });

  it("split weights take at most 4 decimal places (what the database keeps)", () => {
    const line = (typed: number) => ({
      what: "Pots",
      amount_minor: 100,
      split: { mode: "percent", targets: [{ type: "plant", id, typed }] },
    });
    expect(PurchaseLineInputSchema.safeParse(line(33.3333)).success).toBe(true);
    expect(PurchaseLineInputSchema.safeParse(line(123456789.1234)).success).toBe(true);
    expect(PurchaseLineInputSchema.safeParse(line(33.33333)).success).toBe(false);
  });
});

describe("CostRangeQuery", () => {
  it("custom needs from and to, in order", () => {
    expect(CostRangeQuery.safeParse({ preset: "custom" }).success).toBe(false);
    expect(CostRangeQuery.safeParse({ preset: "custom", from: "2026-02-01" }).success).toBe(false);
    expect(CostRangeQuery.safeParse({ preset: "custom", from: "2026-02-10", to: "2026-02-01" }).success).toBe(false);
    expect(CostRangeQuery.safeParse({ preset: "custom", from: "2026-02-01", to: "2026-02-10" }).success).toBe(true);
    expect(CostRangeQuery.safeParse({ preset: "all" }).success).toBe(true);
  });
});
