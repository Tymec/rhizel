import { describe, expect, it } from "vitest";
import {
  CARE_KINDS,
  careState,
  dueDate,
  intersectRanges,
  learnedDays,
  MaintenanceInputSchema,
  outOfRange,
  ReadingInputSchema,
  staysWhileAway,
  templateRules,
} from "../src/care.js";

const ID = "11111111-1111-4111-8111-111111111111";

describe("care model", () => {
  it("dueDate adds the interval to the later of last done and anchor", () => {
    expect(dueDate({ lastDone: "2026-11-01", anchor: "2026-11-10", everyDays: 3, snoozedUntil: null })).toBe(
      "2026-11-13",
    );
    expect(dueDate({ lastDone: "2026-11-12", anchor: "2026-11-10", everyDays: 3, snoozedUntil: null })).toBe(
      "2026-11-15",
    );
    expect(dueDate({ lastDone: null, anchor: "2026-12-30", everyDays: 3, snoozedUntil: null })).toBe("2027-01-02");
  });

  it("snooze pushes the due date, never pulls it", () => {
    expect(dueDate({ lastDone: "2026-11-12", anchor: "2026-11-01", everyDays: 3, snoozedUntil: "2026-11-20" })).toBe(
      "2026-11-20",
    );
    expect(dueDate({ lastDone: "2026-11-12", anchor: "2026-11-01", everyDays: 3, snoozedUntil: "2026-11-10" })).toBe(
      "2026-11-15",
    );
  });

  it("states by calendar day", () => {
    const today = "2026-11-15";
    expect(
      ["2026-11-14", "2026-11-15", "2026-11-16", "2026-11-17", "2026-11-18", null].map((d) => careState(d, today)),
    ).toEqual(["overdue", "overdue", "soon", "soon", "ok", "none"]);
  });

  it("learned interval needs three gaps", () => {
    expect(learnedDays(["2026-11-01", "2026-11-06", "2026-11-10"])).toBeNull();
    expect(learnedDays(["2026-11-10", "2026-11-01", "2026-11-16", "2026-11-06"])).toBe(5);
  });

  it("templates follow 04 §4a", () => {
    expect(templateRules({ scope: "system", type: "dwc", waterRisk: "static" })).toEqual([
      { kind: "reading", every_days: 3 },
      { kind: "top_up", every_days: 3 },
      { kind: "reservoir_change", every_days: 14 },
      { kind: "calibrate", every_days: 21 },
      { kind: "clean", every_days: null },
      { kind: "check_trays", every_days: 2 },
    ]);
    const soil = templateRules({ scope: "system", type: "soil_pot", waterRisk: "none", soil: { waterEvery: 5 } });
    expect(soil[0]).toEqual({ kind: "water", every_days: 5, learn: true });
    expect(soil.find((r) => r.kind === "fertilize")?.every_days).toBe(28);
    expect(soil.some((r) => r.kind === "check_trays")).toBe(false);
    expect(templateRules({ scope: "vessel", kind: "cube_tray" })).toEqual([
      { kind: "mist", every_days: 1 },
      { kind: "check", every_days: 7 },
    ]);
    // Water vessels: the water change is the reminder; a check is logged, not reminded.
    for (const kind of ["jar", "glass", "vase"] as const)
      expect(templateRules({ scope: "vessel", kind })).toEqual([
        { kind: "change_water", every_days: 5 },
        { kind: "check", every_days: null },
      ]);
  });

  it("intersecting ranges", () => {
    expect(intersectRanges([[5.5, 6.5], [5.8, 6.3], undefined])).toEqual([5.8, 6.3]);
    expect(
      intersectRanges([
        [5, 5.5],
        [6, 7],
      ]),
    ).toBeUndefined();
    expect(intersectRanges([undefined])).toBeUndefined();
    expect(outOfRange(6.8, [5.8, 6.3])).toBe(true);
    expect(outOfRange(6.0, [5.8, 6.3])).toBe(false);
    expect(outOfRange(6.0, undefined)).toBe(false);
  });

  it("inputs are validated", () => {
    expect(MaintenanceInputSchema.safeParse({ scope_type: "system", scope_id: ID, kind: "reading" }).success).toBe(
      false,
    );
    expect(
      MaintenanceInputSchema.safeParse({ scope_type: "system", scope_id: ID, kind: "top_up", data: { litres: 3.5 } })
        .success,
    ).toBe(true);
    expect(
      MaintenanceInputSchema.safeParse({ scope_type: "system", scope_id: ID, kind: "top_up", data: { foo: 1 } })
        .success,
    ).toBe(false);
    expect(ReadingInputSchema.safeParse({ scope_type: "system", scope_id: ID }).success).toBe(false);
    expect(ReadingInputSchema.safeParse({ scope_type: "system", scope_id: ID, ph: 15 }).success).toBe(false);
    expect(ReadingInputSchema.safeParse({ scope_type: "system", scope_id: ID, ph: 6.1 }).success).toBe(true);
  });
});

describe("what away mode leaves alone", () => {
  const staying = (source: string) => CARE_KINDS.filter((kind) => staysWhileAway({ kind, source }));
  it("the tray check always, a top-up only when a sensor asked for it, nothing else", () => {
    expect(staying("rule")).toEqual(["check_trays"]);
    expect(staying("one_off")).toEqual(["check_trays"]);
    expect(new Set(staying("reading"))).toEqual(new Set(["check_trays", "top_up"]));
  });
});
