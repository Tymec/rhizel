import { describe, expect, it } from "vitest";
import {
  BADGE_LINES,
  BADGE_TIERS,
  badgeLine,
  badgeTier,
  CostRangeQuery,
  CustomRangeError,
  currencyForLocale,
  lineKind,
  MarketPriceInputSchema,
  PurchaseLineInputSchema,
  PurchasePatchSchema,
  rangeFor,
  SplitError,
  splitShares,
} from "../src/costs.js";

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
    expect(PurchasePatchSchema.safeParse({ shop: "Obi" }).success).toBe(true);
    expect(PurchasePatchSchema.safeParse({ lines: [] }).success).toBe(false);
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
