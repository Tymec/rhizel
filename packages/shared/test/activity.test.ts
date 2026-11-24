import { describe, expect, it } from "vitest";
import { ACTIVITY_ACTIONS, ACTOR_TYPES, ActivityQuerySchema } from "../src/activity.js";

describe("activity vocabulary", () => {
  it("query defaults to 50 entries", () => {
    expect(ActivityQuerySchema.parse({})).toEqual({ limit: 50 });
  });

  it("rejects a limit over 100 and unknown actor types", () => {
    expect(ActivityQuerySchema.safeParse({ limit: 101 }).success).toBe(false);
    expect(ActivityQuerySchema.safeParse({ actor_type: "robot" }).success).toBe(false);
  });

  it("coerces query-string numbers and checks the day format", () => {
    expect(ActivityQuerySchema.parse({ limit: "5", until: "2026-11-24" })).toEqual({ limit: 5, until: "2026-11-24" });
    expect(ActivityQuerySchema.safeParse({ until: "24.11.2026" }).success).toBe(false);
  });

  it("actions are dotted lower-case names without duplicates", () => {
    for (const a of ACTIVITY_ACTIONS) expect(a).toMatch(/^[a-z_]+\.[a-z_]+$/);
    expect(new Set(ACTIVITY_ACTIONS).size).toBe(ACTIVITY_ACTIONS.length);
  });

  it("has the four actor types", () => {
    expect(ACTOR_TYPES).toEqual(["user", "assistant", "automation", "system"]);
  });
});
