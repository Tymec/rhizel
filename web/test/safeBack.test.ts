import { describe, expect, it } from "vitest";
import { safeBack, withParam } from "../src/safeBack";

describe("safeBack", () => {
  it("follows same-app paths only", () => {
    expect(safeBack("/plants/new?wish=1")).toBe("/plants/new?wish=1");
    expect(safeBack("/propagation?tab=wishlist&wish=1&got=1")).toBe("/propagation?tab=wishlist&wish=1&got=1");
    expect(safeBack("//evil.com")).toBeNull();
    expect(safeBack("https://x")).toBeNull();
    expect(safeBack("javascript:alert(1)")).toBeNull();
    expect(safeBack("/\\evil")).toBeNull();
    expect(safeBack("plants")).toBeNull();
    expect(safeBack("")).toBeNull();
    expect(safeBack(null)).toBeNull();
  });

  it("refuses paths that normalise to another host", () => {
    expect(safeBack("/.//evil.com")).toBeNull();
    expect(safeBack("/..//evil.com")).toBeNull();
    expect(safeBack("/\t/evil.com")).toBeNull();
    expect(safeBack("/\n/evil.com")).toBeNull();
    expect(safeBack("/a/../plants")).toBe("/plants");
  });
});

describe("withParam", () => {
  it("adds the param and keeps the query and hash", () => {
    expect(withParam("/propagation?tab=wishlist&wish=1#top", "species", "kiwi")).toBe(
      "/propagation?tab=wishlist&wish=1&species=kiwi#top",
    );
    expect(withParam("/plants/new", "species", "a b")).toBe("/plants/new?species=a+b");
  });

  it("gives null for a path that isn't safe, before or after normalising", () => {
    expect(withParam("/.//evil.com/x", "species", "kiwi")).toBeNull();
    expect(withParam("/..//evil.com", "species", "kiwi")).toBeNull();
    expect(withParam("//evil.com", "species", "kiwi")).toBeNull();
  });
});
