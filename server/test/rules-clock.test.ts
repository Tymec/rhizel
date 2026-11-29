import { describe, expect, it } from "vitest";
import { Clocks } from "../src/rules/clock.js";

const T0 = new Date("2026-11-28T12:00:00Z").getTime();
const at = (min: number) => new Date(T0 + min * 60_000);
const TEN = 10 * 60_000;

describe("out-since clocks", () => {
  it("a value has to stay out for the whole time", () => {
    const c = new Clocks();
    for (const m of [0, 5, 9]) c.feed("k", "warn", at(m));
    expect(c.confirmed("k", at(9), TEN)).toBe("ok");
    expect(c.confirmed("k", at(10), TEN)).toBe("warn");
  });

  it("one value back in range starts it again", () => {
    const c = new Clocks();
    c.feed("k", "warn", at(0));
    c.feed("k", "ok", at(6));
    c.feed("k", "warn", at(6.5));
    expect(c.confirmed("k", at(15), TEN)).toBe("ok");
    expect(c.confirmed("k", at(16.5), TEN)).toBe("warn");
  });

  it("critical needs critical for the whole time, else it's a warning", () => {
    const c = new Clocks();
    c.feed("a", "crit", at(0));
    expect(c.confirmed("a", at(10), TEN)).toBe("crit");
    const d = new Clocks();
    d.feed("k", "warn", at(0));
    d.feed("k", "crit", at(5));
    expect(d.confirmed("k", at(12), TEN)).toBe("warn");
    expect(d.confirmed("k", at(15), TEN)).toBe("crit");
  });

  it("lowering is immediate", () => {
    const c = new Clocks();
    c.feed("k", "crit", at(0));
    expect(c.confirmed("k", at(11), TEN)).toBe("crit");
    c.feed("k", "warn", at(11));
    expect(c.confirmed("k", at(11), TEN)).toBe("warn");
    c.feed("k", "ok", at(12));
    expect(c.confirmed("k", at(12), TEN)).toBe("ok");
  });

  it("an unknown key is ok; forget and prune drop keys", () => {
    const c = new Clocks();
    expect(c.confirmed("none", at(0), TEN)).toBe("ok");
    c.feed("old", "warn", at(0));
    c.feed("new", "warn", at(24 * 60));
    c.prune(at(25 * 60));
    expect(c.keys()).toEqual(["new"]);
    c.forget("new");
    expect(c.keys()).toEqual([]);
  });

  it("knows the raw level it was last fed and since when", () => {
    const c = new Clocks();
    c.feed("k", "warn", at(0));
    c.feed("k", "warn", at(3));
    expect(c.last("k")).toEqual({ raw: "warn", since: at(0), at: at(3) });
  });
});
