import { describe, expect, it } from "vitest";
import { PacketInputSchema } from "../src/packets.js";
import { PlantInputSchema } from "../src/plants.js";
import {
  fromLabel,
  WISH_MESSAGES,
  WishGotSchema,
  WishInputSchema,
  WishPatchSchema,
  WishQuerySchema,
  wishName,
  wishNameProblem,
  wishReady,
} from "../src/wishes.js";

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
    const both = WishInputSchema.safeParse({ species_id: "x", species_text: "y" });
    expect(both.success).toBe(false);
    expect(both.error?.issues[0]?.message).toBe(WISH_MESSAGES.bothSpecies);
  });

  it("explains a link that is not a URL at all", () => {
    const r = WishInputSchema.safeParse({ species_text: "A", link: "shop.example/x" });
    expect(r.error?.issues[0]?.message).toBe(WISH_MESSAGES.badLink);
  });

  it("allows only http(s) links and real months", () => {
    for (const link of ["javascript:alert(1)", "ftp://a", "shop.example/x"])
      expect(WishInputSchema.safeParse({ species_text: "A", link }).success).toBe(false);
    expect(WishInputSchema.safeParse({ species_text: "A", from_month: "2027-13" }).success).toBe(false);
    expect(WishInputSchema.safeParse({ species_text: "A", from_month: "2027-3" }).success).toBe(false);
  });

  it("keeps months within years 1900–2199", () => {
    for (const from_month of ["0000-03", "0001-01", "1899-12", "2200-01", "9999-12"]) {
      const r = WishInputSchema.safeParse({ species_text: "A", from_month });
      expect(r.success).toBe(false);
      expect(r.error?.issues[0]?.message).toBe("Use YYYY-MM");
    }
    for (const from_month of ["1900-01", "2199-12"])
      expect(WishInputSchema.safeParse({ species_text: "A", from_month }).success).toBe(true);
  });

  it("accepts a full wish and defaults the form to seeds", () => {
    expect(
      WishInputSchema.safeParse({
        species_text: "Passion fruit",
        form: "seeds",
        link: "https://shop.example/x",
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

describe("wishNameProblem", () => {
  it("names the problem or returns null", () => {
    expect(wishNameProblem({})).toBe(WISH_MESSAGES.needsName);
    expect(wishNameProblem({ species_id: null, species_text: "", cultivar: null })).toBe(WISH_MESSAGES.needsName);
    expect(wishNameProblem({ species_id: "a", species_text: "b" })).toBe(WISH_MESSAGES.bothSpecies);
    expect(wishNameProblem({ species_id: "a", cultivar: "c" })).toBeNull();
    expect(wishNameProblem({ species_text: "b" })).toBeNull();
  });
});

describe("WishPatchSchema", () => {
  it("accepts nulls to clear fields but not a null form", () => {
    expect(
      WishPatchSchema.safeParse({
        species_id: null,
        species_text: null,
        cultivar: null,
        source: null,
        link: null,
        from_month: null,
        notes: null,
      }).success,
    ).toBe(true);
    expect(WishPatchSchema.safeParse({}).success).toBe(true);
    expect(WishPatchSchema.safeParse({ form: null }).success).toBe(false);
    expect(WishPatchSchema.safeParse({ link: "ftp://a" }).success).toBe(false);
  });
});

describe("WishQuerySchema", () => {
  it("takes include_got=true only", () => {
    expect(WishQuerySchema.parse({ include_got: "true" })).toEqual({ include_got: "true" });
    expect(WishQuerySchema.parse({})).toEqual({});
    expect(WishQuerySchema.safeParse({ include_got: "false" }).success).toBe(false);
  });
});

describe("WishGotSchema message", () => {
  it("says what to give", () => {
    expect(WishGotSchema.safeParse({}).error?.issues[0]?.message).toBe(WISH_MESSAGES.gotNeedsOne);
    expect(WISH_MESSAGES.formLocked).toBe("A wish you got can't change between seeds, plant and cutting");
    expect(WISH_MESSAGES.gotNeedsOne).toBe("Give exactly one of packet_id or plant_id");
  });
});

describe("wish_id on packets and plants", () => {
  it("takes a uuid and refuses anything else", () => {
    const packet = { species_id: "s", count_kind: "unknown" as const };
    expect(PacketInputSchema.safeParse({ ...packet, wish_id: id1 }).success).toBe(true);
    expect(PacketInputSchema.safeParse({ ...packet, wish_id: "nope" }).success).toBe(false);
    const plant = { name: "P", species_id: "s", origin: "bought" as const };
    expect(PlantInputSchema.safeParse({ ...plant, wish_id: id1 }).success).toBe(true);
    expect(PlantInputSchema.safeParse({ ...plant, wish_id: "nope" }).success).toBe(false);
  });
});
