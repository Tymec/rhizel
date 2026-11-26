import { afterEach, describe, expect, it, vi } from "vitest";
import { detourFor, endDetour, handSpecies, startDetour } from "../src/wishDetour";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  endDetour();
});

const W1 = "77777777-7777-4777-8777-000000000001";

describe("wishDetour", () => {
  it("hands the species to the form's own history entry only", () => {
    startDetour({ key: "form", wishId: W1, form: "plant" });
    handSpecies("dwarf-fig");
    expect(detourFor("form")).toEqual({ key: "form", wishId: W1, form: "plant", species: "dwarf-fig" });
    expect(detourFor("form")?.species).toBe("dwarf-fig"); // reading doesn't use it up
    expect(detourFor("another-entry")).toBeNull();
  });

  it("a new detour replaces the old one, and ending forgets it", () => {
    startDetour({ key: "a", wishId: W1, form: "plant" });
    handSpecies("dwarf-fig");
    startDetour({ key: "b", wishId: W1, form: "packet" });
    expect(detourFor("a")).toBeNull();
    expect(detourFor("b")?.species).toBeUndefined();
    endDetour();
    expect(detourFor("b")).toBeNull();
  });

  it("survives a reload through sessionStorage", async () => {
    startDetour({ key: "form", wishId: W1, form: "packet" });
    handSpecies("passiflora-edulis");
    vi.resetModules();
    const fresh = await import("../src/wishDetour");
    expect(fresh.detourFor("form")?.species).toBe("passiflora-edulis");
    fresh.endDetour();
  });

  it("works when sessionStorage throws on write (quota)", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    startDetour({ key: "form", wishId: W1, form: "plant" });
    handSpecies("dwarf-fig");
    expect(detourFor("form")?.species).toBe("dwarf-fig");
  });

  it("works when sessionStorage isn't there at all", () => {
    vi.stubGlobal("sessionStorage", undefined);
    startDetour({ key: "form", wishId: W1, form: "plant" });
    handSpecies("dwarf-fig");
    expect(detourFor("form")?.species).toBe("dwarf-fig");
    expect(detourFor("other")).toBeNull();
  });
});
