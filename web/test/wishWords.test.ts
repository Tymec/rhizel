import type { ActivityEntry } from "@rhizel/shared";
import { describe, expect, it } from "vitest";
import type { SpeciesView } from "../src/api/queries";
import { entryLine } from "../src/components/activityWords";
import { speciesByName } from "../src/components/WishParts";
import { species } from "./fixtures";

const entry = (action: string): ActivityEntry => ({
  id: "1",
  time: "2026-11-15T12:00:00Z",
  actor: { type: "user", id: null, label: "You" },
  action: action as ActivityEntry["action"],
  target: { type: "wish", id: "w", label: "Little Miss Figgy" },
  entry: null,
  place_id: null,
  data: {},
  reason: null,
  group_id: null,
  undo: null,
  undone: null,
  undoes: null,
});

describe("wish activity sentences", () => {
  it("says what happened to the wish", () => {
    expect(
      ["wish.create", "wish.update", "wish.got", "wish.back", "wish.delete"].map((a) => entryLine(entry(a))),
    ).toEqual([
      "Added wish · Little Miss Figgy",
      "Changed wish · Little Miss Figgy",
      "Marked as owned · Little Miss Figgy",
      "Back on the wishlist · Little Miss Figgy",
      "Removed wish · Little Miss Figgy",
    ]);
  });
});

describe("speciesByName", () => {
  const list = [
    ...(species as SpeciesView[]),
    { ...(species[0] as SpeciesView), id: "jalapeno", names: { common: "Jalapeño" } },
  ] as SpeciesView[];

  it("matches a written name ignoring case and accents", () => {
    expect(speciesByName(list, "jalapeno")?.id).toBe("jalapeno");
    expect(speciesByName(list, "  JALAPEÑO ")?.id).toBe("jalapeno");
    expect(speciesByName(list, "habanero")?.id).toBe("capsicum-chinense");
  });

  it("matches nothing for an empty or unknown name", () => {
    expect(speciesByName(list, "")).toBeUndefined();
    expect(speciesByName(list, null)).toBeUndefined();
    expect(speciesByName(list, "Spider lily")).toBeUndefined();
  });
});
