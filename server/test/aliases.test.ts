import { describe, expect, it } from "vitest";
import { aliasChanges, aliasPatch, assertAliases, foldAlias } from "../src/aliases.js";
import { HttpError } from "../src/errors.js";

const refused = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(HttpError);
    expect((e as HttpError).statusCode).toBe(400);
    return (e as HttpError).message;
  }
  throw new Error("expected a refusal");
};

describe("assertAliases", () => {
  it("accepts up to ten trimmed names", () => {
    const ten = Array.from({ length: 10 }, (_, i) => `  Name ${i} `);
    expect(assertAliases("Thing", ten)).toEqual(ten.map((s) => s.trim()));
    expect(assertAliases("Thing", [])).toEqual([]);
    expect(assertAliases("Thing", undefined)).toEqual([]);
    expect(refused(() => assertAliases("Thing", [...ten, "Eleven"]))).toMatch(/10/);
  });

  it("refuses an alias equal to the thing's own name ignoring case and accents", () => {
    expect(refused(() => assertAliases("Crème Brûlée", ["creme brulee"]))).toMatch(/own name/i);
    expect(refused(() => assertAliases("Basil", ["BASIL "]))).toMatch(/own name/i);
  });

  it("allows the same alias on two different things", () => {
    expect(assertAliases("Basil", ["sweet"])).toEqual(["sweet"]);
    expect(assertAliases("Thai basil", ["sweet"])).toEqual(["sweet"]);
  });

  it("refuses a duplicate inside one list ignoring case and accents", () => {
    expect(refused(() => assertAliases("Thing", ["Café", "cafe"]))).toMatch(/once/i);
  });

  it("skips the own-name check when no display name is given", () => {
    expect(assertAliases(null, ["Basil"])).toEqual(["Basil"]);
  });

  it("refuses 41 characters and accepts 40", () => {
    expect(assertAliases("Thing", ["a".repeat(40)])).toHaveLength(1);
    expect(refused(() => assertAliases("Thing", ["a".repeat(41)]))).toMatch(/40/);
  });

  it("refuses an empty alias", () => {
    expect(refused(() => assertAliases("Thing", ["  "]))).toMatch(/empty|blank/i);
  });

  it("re-exports foldAlias", () => {
    expect(foldAlias("Café")).toBe("cafe");
  });
});

describe("aliasPatch and aliasChanges", () => {
  it("keeps the list when omitted and replaces it when given", () => {
    expect(aliasPatch(["a", "b"], undefined)).toEqual(["a", "b"]);
    expect(aliasPatch(["a", "b"], ["c"])).toEqual(["c"]);
    expect(aliasPatch(["a"], [])).toEqual([]);
    expect(refused(() => aliasPatch(["a"], ["Own"], "own"))).toMatch(/own name/i);
  });

  it("aliasChanges returns a readable diff for the activity log", () => {
    expect(aliasChanges(["a"], ["a"])).toBeNull();
    expect(aliasChanges(["a"], ["a", "b"])).toEqual({ aliases: [["a"], ["a", "b"]] });
    expect(aliasChanges([], ["x"])).toEqual({ aliases: [[], ["x"]] });
  });
});
