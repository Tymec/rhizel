import type { CareStatus } from "@rhizel/shared";
import { describe, expect, it } from "vitest";
import { careLabel, careSub, notWatchingWhy } from "../src/components/care/careWords";
import { strings } from "../src/strings";

const kind = (over: Partial<CareStatus> = {}, watch: Partial<NonNullable<CareStatus["watch"]>> = {}): CareStatus => ({
  kind: "top_up",
  rule_id: null,
  every_days: null,
  learned: false,
  text: null,
  last_done: null,
  due: null,
  state: "none",
  paused: null,
  hint: null,
  watch: {
    state: "not_watched",
    kind: "top_up",
    node_id: "n1",
    node_name: "Peace lily node",
    reason: "offline",
    since: null,
    ...watch,
  },
  ...over,
});

describe("notWatchingWhy", () => {
  it("names the node, or the given subject", () => {
    const w = { node_name: "Peace lily node", reason: "offline" as const, since: null };
    expect(notWatchingWhy(w)).toBe("Peace lily node is offline");
    expect(notWatchingWhy(w, "its node")).toBe("its node is offline");
  });

  it("says 'has been offline since' when it knows when the node was last heard", () => {
    const since = new Date(Date.now() - 2 * 86_400_000).toISOString();
    expect(notWatchingWhy({ node_name: "Peace lily node", reason: "offline", since })).toMatch(
      /^Peace lily node has been offline since \w+/,
    );
    expect(notWatchingWhy({ node_name: null, reason: "offline", since })).toMatch(
      /^the pot node has been offline since \w+/,
    );
  });

  it("explains an unconfirmed float in plain words", () => {
    expect(notWatchingWhy({ node_name: "Peace lily node", reason: "unverified", since: null })).toBe(
      "Peace lily node's water float isn't confirmed yet",
    );
  });

  it("falls back to a lowercase 'the pot node'", () => {
    expect(notWatchingWhy({ node_name: null, reason: "trigger_off", since: null })).toBe(
      "the pot node isn't set to make tasks yet",
    );
  });
});

describe("careSub for a pot node", () => {
  it("not watched: the reason, then check the gauge yourself", () => {
    expect(careSub(kind(), "2026-12-18")).toBe("Peace lily node is offline. Check the water gauge yourself.");
    expect(careLabel(kind())).toBe(strings.care.watch.notWatched("Top up"));
  });

  it("starts the sentence with a capital when the node has no name", () => {
    const sub = careSub(kind({}, { node_name: null }), "2026-12-18");
    expect(sub).toBe("The pot node is offline. Check the water gauge yourself.");
  });

  it("a soil pot says to check the soil", () => {
    const sub = careSub(kind({ kind: "water" }, { kind: "water", reason: "uncalibrated" }), "2026-12-18");
    expect(sub).toContain(strings.care.watch.checkSoil);
  });

  it("on the schedule with no interval still says why and to check yourself", () => {
    const k = kind({}, { state: "schedule" });
    const sub = careSub(k, "2026-12-18");
    expect(sub).toContain("Peace lily node is offline");
    expect(sub).toContain(strings.care.watch.checkGauge);
  });

  it("on the schedule with an interval names the interval", () => {
    const k = kind({ every_days: 7, state: "soon", due: "2026-12-20" }, { state: "schedule" });
    expect(careSub(k, "2026-12-18")).toContain(strings.care.watch.onSchedule(7, "Peace lily node is offline"));
  });
});

describe("careSub while a node watches", () => {
  const watched = { state: "watched" as const, reason: null };

  it("never states an interval: the node decides when", () => {
    const k = kind({ kind: "water", every_days: 14, state: "ok", due: null }, { ...watched, kind: "water" });
    expect(careSub(k, "2026-12-18")).toBe("watched by Peace lily node");
    expect(careSub(k, "2026-12-18")).not.toMatch(/every/i);
  });

  it("shows when it was last done, then the node", () => {
    const k = kind(
      { kind: "water", every_days: 14, state: "ok", due: null, last_done: "2026-12-10" },
      { ...watched, kind: "water" },
    );
    expect(careSub(k, "2026-12-18")).toMatch(/^\S.* · watched by Peace lily node$/);
    expect(careSub(k, "2026-12-18")).not.toMatch(/every/i);
  });

  it("says it is due when a reading opened the task", () => {
    const k = kind(
      { kind: "water", every_days: 14, state: "overdue", due: "2026-12-18" },
      { ...watched, kind: "water" },
    );
    expect(careSub(k, "2026-12-18")).toMatch(/^due today.* · watched by Peace lily node$/i);
  });
});
