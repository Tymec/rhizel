import { describe, expect, it } from "vitest";
import { KeyCreateSchema } from "../src/index.js";

describe("KeyCreateSchema", () => {
  it("accepts the mcp scope and defaults to it", () => {
    expect(KeyCreateSchema.parse({ name: " Claude Code " })).toEqual({ name: "Claude Code", scopes: ["mcp"] });
    expect(KeyCreateSchema.parse({ name: "x", scopes: ["mcp"] }).scopes).toEqual(["mcp"]);
  });
  it("rejects scopes that come later, and blank names", () => {
    expect(KeyCreateSchema.safeParse({ name: "x", scopes: ["api"] }).success).toBe(false);
    expect(KeyCreateSchema.safeParse({ name: "x", scopes: ["plugin"] }).success).toBe(false);
    expect(KeyCreateSchema.safeParse({ name: "x", scopes: [] }).success).toBe(false);
    expect(KeyCreateSchema.safeParse({ name: "   " }).success).toBe(false);
  });
});
