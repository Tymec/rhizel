import { describe, expect, it } from "vitest";
import { dueText, relTime } from "../src/index.js";

describe("time words", () => {
  const now = new Date("2026-11-21T15:00:00Z");
  it("relative times", () => {
    expect(relTime("2026-11-21T08:00:00Z", now)).toBe("today");
    expect(relTime("2026-11-20T20:00:00Z", now)).toBe("yesterday");
    expect(relTime("2026-11-18T10:00:00Z", now)).toBe("3 d ago");
    expect(relTime("2026-11-09T10:00:00Z", now)).toBe("9 Nov");
    expect(relTime("2025-12-30T10:00:00Z", now)).toBe("30 Dec 2025");
  });
  it("due text", () => {
    expect(dueText(-2)).toBe("2 d late");
    expect(dueText(0)).toBe("due today");
    expect(dueText(2)).toBe("due in 2 d");
  });
});
