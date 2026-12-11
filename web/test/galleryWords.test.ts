import { describe, expect, it } from "vitest";
import { strings } from "../src/strings";

describe("gallery words", () => {
  it("counts photos", () => {
    expect(strings.gallery.count(0)).toBe("No photos");
    expect(strings.gallery.count(1)).toBe("1 photo");
    expect(strings.gallery.count(14)).toBe("14 photos");
  });

  it("names a month", () => {
    expect(strings.gallery.monthLabel("2026-12")).toBe("December 2026");
    expect(strings.gallery.month("December 2026", 9)).toBe("December 2026 · 9");
  });

  it("words the picker sub-line", () => {
    expect(strings.gallery.ownerSub("Done", "2 d ago")).toBe("Done · last photo 2 d ago");
    expect(strings.gallery.ownerSub(null, "2 d ago")).toBe("Last photo 2 d ago");
  });

  it("words the strip", () => {
    expect(strings.photos.seeAll(14)).toBe("See all 14");
    expect(strings.photos.from("Dragon fruit 1")).toBe("From Dragon fruit 1");
    expect(strings.photos.open("Habanada")).toBe("Open Habanada");
  });
});
