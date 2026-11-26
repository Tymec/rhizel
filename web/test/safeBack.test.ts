import { describe, expect, it } from "vitest";
import { safeBack } from "../src/safeBack";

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
});
