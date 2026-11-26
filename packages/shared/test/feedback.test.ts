import { describe, expect, it } from "vitest";
import { cleanFeedbackText, FeedbackContextSchema, FeedbackInputSchema, FeedbackPatchSchema } from "../src/index.js";

const context = {
  route: "/plants",
  app_version: "0.9.0",
  viewport: { w: 390, h: 844 },
  dpr: 3,
  theme: { resolved: "dark", appearance: "system" },
  user_agent: "test",
  console: [{ at: "2026-11-26T10:00:00.000Z", level: "error", message: "boom" }],
};
const body = { category: "broken", note: "  it broke ", context };

describe("FeedbackInputSchema", () => {
  it("accepts a full body and trims the note", () => {
    expect(FeedbackInputSchema.parse(body).note).toBe("it broke");
  });
  it("refuses a blank note, an unknown category and too many console entries", () => {
    expect(FeedbackInputSchema.safeParse({ ...body, note: "   " }).success).toBe(false);
    expect(FeedbackInputSchema.safeParse({ ...body, category: "idea" }).success).toBe(false);
    const entry = context.console[0];
    const many = { ...context, console: Array.from({ length: 21 }, () => entry) };
    expect(FeedbackInputSchema.safeParse({ ...body, context: many }).success).toBe(false);
  });
});

describe("FeedbackContextSchema", () => {
  it("refuses a dpr outside 0.5-8 and a capture_error over 500 characters", () => {
    expect(FeedbackContextSchema.safeParse(context).success).toBe(true);
    expect(FeedbackContextSchema.safeParse({ ...context, dpr: 0.4 }).success).toBe(false);
    expect(FeedbackContextSchema.safeParse({ ...context, dpr: 9 }).success).toBe(false);
    expect(FeedbackContextSchema.safeParse({ ...context, capture_error: "x".repeat(501) }).success).toBe(false);
    expect(FeedbackContextSchema.safeParse({ ...context, capture_error: "x".repeat(500) }).success).toBe(true);
  });
});

describe("FeedbackPatchSchema", () => {
  it("needs a note to mark fixed, but not to reopen", () => {
    expect(FeedbackPatchSchema.safeParse({ status: "fixed" }).success).toBe(false);
    expect(FeedbackPatchSchema.safeParse({ status: "fixed", fixed_note: "done" }).success).toBe(true);
    expect(FeedbackPatchSchema.safeParse({ status: "open" }).success).toBe(true);
    expect(FeedbackPatchSchema.safeParse({ status: "done" }).success).toBe(false);
  });
});

describe("cleanFeedbackText", () => {
  it("replaces lone surrogates, drops NULs and keeps whole pairs", () => {
    expect(cleanFeedbackText("a\uD83D b\uDC00 c\u0000d \u{1F331}")).toBe("a\uFFFD b\uFFFD cd \u{1F331}");
  });
  it("cleans before the note's blank check", () => {
    expect(FeedbackInputSchema.safeParse({ ...body, note: "\u0000 \u0000" }).success).toBe(false);
  });
});
