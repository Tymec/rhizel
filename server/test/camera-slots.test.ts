import { describe, expect, it } from "vitest";
import { dueSlot, type Hours, nextSlot } from "../src/cameras/slots.js";

const DAY: Hours[] = [{ from: "08:00", to: "20:00" }];
const ALWAYS: Hours[] = [{ from: "00:00", to: "00:00" }];
const MIN = 60_000;

/** Every slot open at some minute between two times: when it opens, and how many minutes it stays open. */
function slots(from: string, to: string, tz: string, every: number, hours: Hours[]) {
  const open = new Map<string, number>();
  for (let t = Date.parse(from); t < Date.parse(to); t += MIN) {
    const slot = dueSlot(new Date(t), tz, every, hours);
    if (!slot) continue;
    const at = slot.at.toISOString().slice(5, 16);
    open.set(at, (open.get(at) ?? 0) + 1);
  }
  return [...open];
}
const times = (...a: Parameters<typeof slots>) => slots(...a).map(([at]) => at);

describe("timelapse slots", () => {
  it("every hour is each full hour, for 20 minutes, also where the clock is half an hour off", () => {
    const hourly = slots("2026-06-10T00:00Z", "2026-06-11T00:00Z", "UTC", 60, DAY);
    expect([hourly.length, hourly[0], hourly.at(-1)]).toEqual([12, ["06-10T08:00", 20], ["06-10T19:00", 20]]);
    expect(times("2026-06-10T02:00Z", "2026-06-10T05:00Z", "Asia/Kolkata", 60, DAY)).toEqual([
      "06-10T02:30",
      "06-10T03:30",
      "06-10T04:30",
    ]);
  });

  it("custom steps are counted from noon and never overlap", () => {
    expect(times("2026-06-10T00:00Z", "2026-06-11T00:00Z", "UTC", 180, DAY)).toEqual([
      "06-10T09:00",
      "06-10T12:00",
      "06-10T15:00",
      "06-10T18:00",
    ]);
    const ten = slots("2026-06-10T00:00Z", "2026-06-11T00:00Z", "UTC", 10, ALWAYS);
    expect([ten.length, ten.every(([, open]) => open === 10)]).toEqual([144, true]);
    // 7 hours doesn't divide a day: each day starts over from its noon.
    expect(times("2026-06-10T00:00Z", "2026-06-12T00:00Z", "UTC", 420, ALWAYS)).toEqual([
      "06-10T05:00",
      "06-10T12:00",
      "06-10T19:00",
      "06-11T05:00",
      "06-11T12:00",
      "06-11T19:00",
    ]);
  });

  it("the slots of a day cover it whole, on clock change days too", () => {
    for (const [from, hours] of [
      ["2026-03-28T23:00Z", 23],
      ["2026-10-24T22:00Z", 25],
    ] as const)
      for (const every of [10, 45, 60, 420, 1440]) {
        const seen = new Map<number, number>();
        for (let t = Date.parse(from); t < Date.parse(from) + hours * 60 * MIN; t += 5 * MIN) {
          const s = dueSlot(new Date(t), "Europe/Berlin", every, ALWAYS);
          if (s) seen.set(s.from.getTime(), s.until.getTime());
        }
        let edge = Date.parse(from);
        for (const [a, b] of [...seen].sort((x, y) => x[0] - y[0])) {
          expect([every, a]).toEqual([every, edge]);
          edge = b;
        }
        expect([every, edge]).toEqual([every, Date.parse(from) + hours * 60 * MIN]);
      }
  });

  it("once a day is noon local time, across the clock changes, with two hours to take it", () => {
    expect(slots("2026-03-28T00:00Z", "2026-03-30T00:00Z", "Europe/Berlin", 1440, DAY)).toEqual([
      ["03-28T11:00", 120],
      ["03-29T10:00", 120],
    ]);
    expect(times("2026-10-24T00:00Z", "2026-10-26T00:00Z", "Europe/Berlin", 1440, DAY)).toEqual([
      "10-24T10:00",
      "10-25T11:00",
    ]);
  });

  it("once a day with the light off at noon is the time in its hours nearest noon", () => {
    const daily = (from: string, to: string) =>
      times("2026-06-10T00:00Z", "2026-06-11T00:00Z", "UTC", 1440, [{ from, to }]);
    expect(daily("15:00", "23:00")).toEqual(["06-10T15:00"]);
    // Before it goes off, so there is time to take it.
    expect(daily("02:00", "10:00")).toEqual(["06-10T09:40"]);
    // Through midnight: 18:00 is nearer noon than 05:40.
    expect(daily("18:00", "06:00")).toEqual(["06-10T18:00"]);
    // A light on for ten minutes.
    expect(daily("13:00", "13:10")).toEqual(["06-10T13:00"]);
  });

  it("the next one is the open slot until it has a picture, then the following", () => {
    const next = (now: string, last: string | null) =>
      nextSlot(new Date(now), "UTC", 1440, DAY, last ? new Date(last) : null)?.toISOString();
    expect(next("2026-06-10T09:00Z", null)).toBe("2026-06-10T12:00:00.000Z");
    expect(next("2026-06-10T13:00Z", null)).toBe("2026-06-10T12:00:00.000Z");
    expect(next("2026-06-10T14:00Z", null)).toBe("2026-06-11T12:00:00.000Z");
    // Taken this morning, while the interval was another: that is today's.
    expect(next("2026-06-10T11:00Z", "2026-06-10T09:00Z")).toBe("2026-06-11T12:00:00.000Z");
  });
});
