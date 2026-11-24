import { describe, expect, it } from "vitest";
import { dueText, nowIn, parseLocalTime, relTime } from "../src/index.js";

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

describe("local times", () => {
  it("parseLocalTime reads wall-clock times in the given zone, across DST", () => {
    expect(parseLocalTime("2026-07-10T09:00", "Europe/Warsaw")?.toISOString()).toBe("2026-07-10T07:00:00.000Z");
    expect(parseLocalTime("2026-01-10T09:00", "Europe/Warsaw")?.toISOString()).toBe("2026-01-10T08:00:00.000Z");
    expect(parseLocalTime("2026-01-10T09:00:30", "Europe/Warsaw")?.toISOString()).toBe("2026-01-10T08:00:30.000Z");
    expect(parseLocalTime("2026-07-10T09:00", "UTC")?.toISOString()).toBe("2026-07-10T09:00:00.000Z");
  });
  it("parseLocalTime: one DST rule in every zone (a skipped time moves forward, a repeated one is the earlier)", () => {
    const at = (wall: string, zone: string) => parseLocalTime(wall, zone)?.toISOString();
    // Spring gap: 02:30 doesn't exist, it becomes 03:30 summer time.
    expect(at("2026-03-29T02:30", "Europe/Warsaw")).toBe("2026-03-29T01:30:00.000Z");
    expect(at("2026-03-08T02:30", "America/New_York")).toBe("2026-03-08T07:30:00.000Z");
    expect(at("2026-10-04T02:30", "Australia/Sydney")).toBe("2026-10-03T16:30:00.000Z");
    // Autumn overlap: the time happens twice; take the first (still summer time).
    expect(at("2026-10-25T02:30", "Europe/Warsaw")).toBe("2026-10-25T00:30:00.000Z");
    expect(at("2026-11-01T01:30", "America/New_York")).toBe("2026-11-01T05:30:00.000Z");
    expect(at("2026-04-05T02:30", "Australia/Sydney")).toBe("2026-04-04T15:30:00.000Z");
  });
  it("parseLocalTime passes explicit offsets through", () => {
    expect(parseLocalTime("2026-07-10T09:00:00Z", "Europe/Warsaw")?.toISOString()).toBe("2026-07-10T09:00:00.000Z");
    expect(parseLocalTime("2026-07-10T09:00+05:00", "Europe/Warsaw")?.toISOString()).toBe("2026-07-10T04:00:00.000Z");
  });
  it("parseLocalTime rejects garbage and impossible dates", () => {
    expect(parseLocalTime("tomorrow", "UTC")).toBeNull();
    expect(parseLocalTime("2026-02-30T09:00", "UTC")).toBeNull();
    expect(parseLocalTime("2026-07-10T25:00", "UTC")).toBeNull();
    expect(parseLocalTime("2026-07-10", "UTC")).toBeNull();
  });
  it("nowIn gives the local wall clock", () => {
    expect(nowIn("Europe/Warsaw", new Date("2026-07-10T07:05:00Z"))).toBe("2026-07-10T09:05");
    expect(nowIn("UTC", new Date("2026-01-10T23:59:00Z"))).toBe("2026-01-10T23:59");
  });
});
