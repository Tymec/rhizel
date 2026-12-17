import { describe, expect, it } from "vitest";
import { aliasesChanged, cleanAlias } from "../src/lib/aliases";
import { strings } from "../src/strings";

describe("cleanAlias", () => {
  it("cleanAlias trims and refuses an empty name", () => {
    expect(cleanAlias("  Rosie  ", [], "Pot")).toEqual({ ok: true, value: "Rosie" });
    expect(cleanAlias("   ", [], "Pot")).toEqual({ ok: false, error: null });
  });

  it("cleanAlias refuses more than 40 characters", () => {
    expect(cleanAlias("x".repeat(41), [], "Pot")).toEqual({ ok: false, error: strings.aliases.tooLong });
    expect(cleanAlias("x".repeat(40), [], "Pot").ok).toBe(true);
  });

  it("cleanAlias refuses a duplicate ignoring case and accents", () => {
    expect(cleanAlias("jalapeno", ["Jalapeño"], "Pot")).toEqual({ ok: false, error: strings.aliases.taken });
  });

  it("cleanAlias refuses the thing's own name", () => {
    expect(cleanAlias(" pot ", [], "Pot")).toEqual({ ok: false, error: strings.aliases.sameAsName });
  });

  it("an eleventh other name is refused", () => {
    const ten = Array.from({ length: 10 }, (_, i) => `n${i}`);
    expect(cleanAlias("one more", ten, "Pot")).toEqual({ ok: false, error: strings.aliases.tooMany });
  });
});

describe("aliasesChanged", () => {
  it("compares the lists in order, treating a missing list as empty", () => {
    expect(aliasesChanged(["a", "b"], ["a", "b"])).toBe(false);
    expect(aliasesChanged(["a", "b"], ["b", "a"])).toBe(true);
    expect(aliasesChanged(undefined, [])).toBe(false);
    expect(aliasesChanged(undefined, ["a"])).toBe(true);
  });
});
