import { describe, expect, it } from "vitest";
import { type NavModelInput, navModel, type SafetyNavInput } from "../src/components/navItems";

const input = (over: Partial<NavModelInput> = {}): NavModelInput => ({
  alerts: 0,
  safety: { in_use: false, water_nodes: false, badge: "warn", emergency: false },
  costs: false,
  newerRelease: false,
  ...over,
});
const safety = (over: Partial<SafetyNavInput>) => ({
  in_use: true,
  water_nodes: false,
  badge: "ok" as const,
  emergency: false,
  ...over,
});
const labels = (xs: { label: string }[]) => xs.map((x) => x.label);

describe("navModel", () => {
  it("fresh install: four places, nothing risen, More is Activity, Gallery and Guides", () => {
    const m = navModel(input());
    expect(labels(m.places)).toEqual(["Today", "Plants", "Spaces", "Propagate"]);
    expect(m.risen).toEqual([]);
    expect(labels(m.more)).toEqual(["Activity", "Gallery", "Guides"]);
    expect(m.safetyPinned).toBe(false);
    expect(m.moreMark).toBeNull();
  });
  it("Costs extra on puts Costs under More", () => {
    expect(labels(navModel(input({ costs: true })).more)).toEqual(["Activity", "Gallery", "Guides", "Costs"]);
  });
  it("a water system with badge ok lists Alerts and Safety under More", () => {
    const m = navModel(input({ safety: safety({}) }));
    expect(m.risen).toEqual([]);
    expect(labels(m.more)).toEqual(["Activity", "Gallery", "Guides", "Alerts", "Safety"]);
  });
  it("in use and not all good: Safety rises", () => {
    const m = navModel(input({ safety: safety({ badge: "warn" }) }));
    expect(labels(m.risen)).toEqual(["Safety"]);
    expect(m.safetyPinned).toBe(true);
    expect(labels(m.more)).not.toContain("Safety");
  });
  it("water nodes pin Safety even when all good", () => {
    const m = navModel(input({ safety: safety({ water_nodes: true }) }));
    expect(labels(m.risen)).toEqual(["Safety"]);
    expect(m.moreMark).toBeNull();
  });
  it("an emergency pins Safety", () => {
    expect(navModel(input({ safety: safety({ emergency: true, badge: "danger" }) })).safetyPinned).toBe(true);
  });
  it("unseen alerts rise and mark More", () => {
    const m = navModel(input({ alerts: 2, safety: safety({}) }));
    expect(labels(m.risen)).toEqual(["Alerts"]);
    expect(labels(m.more)).toEqual(["Activity", "Gallery", "Guides", "Safety"]);
    expect(m.moreMark).toBe("alerts");
  });
  it("a newer release alone marks More with the version", () => {
    expect(navModel(input({ newerRelease: true })).moreMark).toBe("version");
  });
  it("not loaded yet: nothing risen", () => {
    expect(navModel(input({ safety: undefined })).risen).toEqual([]);
  });
  it("Safety that can't be read is pinned, not hidden", () => {
    const m = navModel(input({ safety: "unknown" }));
    expect(labels(m.risen)).toEqual(["Safety"]);
    expect(m.safetyPinned).toBe(true);
    expect(labels(m.more)).toContain("Alerts");
  });
});
