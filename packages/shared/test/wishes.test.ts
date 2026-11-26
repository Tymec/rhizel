import { describe, expect, it } from "vitest";
import { fromLabel, WISH_MESSAGES, WishGotSchema, WishInputSchema, wishName, wishReady } from "../src/wishes.js";

const id1 = "0b3f6a52-6f7c-4a43-9a5e-3f1f5f6a7b8c";
const id2 = "1c4a7b63-7a8d-4b54-8b6f-4a2a6a7b8c9d";

describe("wishReady", () => {
  it("is waiting until the first day of the month", () => {
    expect(wishReady("2027-03", "2027-02-28")).toBe(false);
    expect(wishReady("2027-03", "2027-03-01")).toBe(true);
    expect(wishReady(null, "2020-01-01")).toBe(true);
  });
});

describe("fromLabel", () => {
  it("drops the year inside the next 12 months", () => {
    expect(fromLabel("2027-03", "2026-11-26")).toBe("From March");
    expect(fromLabel("2027-10", "2026-11-26")).toBe("From October");
    expect(fromLabel("2027-11", "2026-11-26")).toBe("From November 2027");
    expect(fromLabel("2028-03", "2026-11-26")).toBe("From March 2028");
  });
});

describe("wishName", () => {
  const common = (id: string) => (id === "pepper" ? "Pepper" : id);
  it("prefers cultivar, then species, then text", () => {
    expect(wishName({ cultivar: "Little Miss Figgy", species_id: "pepper", species_text: null }, common)).toBe(
      "Little Miss Figgy",
    );
    expect(wishName({ cultivar: null, species_id: "pepper", species_text: null }, common)).toBe("Pepper");
    expect(wishName({ cultivar: null, species_id: null, species_text: "spider lily" }, common)).toBe("spider lily");
  });
});

describe("WishInputSchema", () => {
  it("needs a name and not both species fields", () => {
    const r = WishInputSchema.safeParse({ form: "plant" });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.message).toBe(WISH_MESSAGES.needsName);
    expect(WishInputSchema.safeParse({ species_id: "x", species_text: "y" }).success).toBe(false);
  });

  it("allows only http(s) links and real months", () => {
    for (const link of ["javascript:alert(1)", "ftp://a", "kaufland.pl/x"])
      expect(WishInputSchema.safeParse({ species_text: "A", link }).success).toBe(false);
    expect(WishInputSchema.safeParse({ species_text: "A", from_month: "2027-13" }).success).toBe(false);
    expect(WishInputSchema.safeParse({ species_text: "A", from_month: "2027-3" }).success).toBe(false);
  });

  it("accepts a full wish and defaults the form to seeds", () => {
    expect(
      WishInputSchema.safeParse({
        species_text: "Passion fruit",
        form: "seeds",
        link: "https://kaufland.pl/x",
        from_month: "2027-03",
      }).success,
    ).toBe(true);
    expect(WishInputSchema.parse({ cultivar: "Figgy" }).form).toBe("seeds");
  });
});

describe("WishGotSchema", () => {
  it("takes exactly one of packet_id and plant_id", () => {
    expect(WishGotSchema.safeParse({}).success).toBe(false);
    expect(WishGotSchema.safeParse({ packet_id: id1, plant_id: id2 }).success).toBe(false);
    expect(WishGotSchema.safeParse({ packet_id: id1 }).success).toBe(true);
    expect(WishGotSchema.safeParse({ plant_id: id2 }).success).toBe(true);
  });
});
