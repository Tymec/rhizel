import { describe, expect, it, vi } from "vitest";
import { posixTz } from "../src/nodes/posixTz.js";

describe("posixTz", () => {
  it.each([
    ["UTC", "UTC0"],
    ["Europe/Warsaw", "<+01>-1<+02>,M3.5.0,M10.5.0/3"],
    ["Europe/London", "GMT0<+01>,M3.5.0/1,M10.5.0"],
    ["America/New_York", "EST5EDT,M3.2.0,M11.1.0"],
    ["Asia/Tokyo", "<+09>-9"],
    ["Asia/Kolkata", "<+0530>-5:30"],
    ["America/Sao_Paulo", "<-03>3"],
    ["Australia/Sydney", "<+10>-10<+11>,M10.1.0,M4.1.0/3"],
  ])("%s → %s", (iana, posix) => {
    expect(posixTz(iana, 2026)).toBe(posix);
  });

  // Every node's config asks for it, and working it out walks the whole year (about half a second).
  it("works a zone out once", () => {
    const first = posixTz("Europe/Berlin", 2026);
    const spy = vi.spyOn(Intl.DateTimeFormat.prototype, "formatToParts");
    expect(posixTz("Europe/Berlin", 2026)).toBe(first);
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });
});
