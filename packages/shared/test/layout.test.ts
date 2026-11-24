import { describe, expect, test } from "vitest";
import { ContainerSchema, LayoutSchema, layoutFitErrors, siteKeys, siteLabel } from "../src/index.js";

describe("siteKeys", () => {
  test("single layout has one site", () => {
    expect(siteKeys({ type: "single" })).toEqual(["S1"]);
  });
  test("grid keys run row by row", () => {
    expect(siteKeys({ type: "grid", rows: 2, cols: 3, pitch_mm: 125, pot_mm: 50, margin_mm: 20 })).toEqual([
      "R1C1",
      "R1C2",
      "R1C3",
      "R2C1",
      "R2C2",
      "R2C3",
    ]);
  });
});

describe("layoutFitErrors", () => {
  const box = { shape: "rect", dims_mm: { l: 400, w: 300, h: 220 } } as const;
  test("a grid that fits has no errors", () => {
    expect(layoutFitErrors(box, { type: "grid", rows: 2, cols: 3, pitch_mm: 125, pot_mm: 50, margin_mm: 20 })).toEqual(
      [],
    );
  });
  test("a grid too big for the box is reported in mm", () => {
    expect(layoutFitErrors(box, { type: "grid", rows: 3, cols: 4, pitch_mm: 125, pot_mm: 50, margin_mm: 20 })).toEqual([
      "Grid is 465 × 340 mm but the container is 400 × 300 mm",
    ]);
  });
  test("grids need a rectangular container", () => {
    expect(
      layoutFitErrors(
        { shape: "round", dims_mm: { top_d: 300, bottom_d: 260, h: 360 } },
        { type: "grid", rows: 2, cols: 2, pitch_mm: 100, pot_mm: 50, margin_mm: 10 },
      ),
    ).toEqual(["Grid layouts need a rectangular container"]);
  });
});

describe("schemas", () => {
  test("rows = 0 is rejected", () => {
    expect(
      LayoutSchema.safeParse({ type: "grid", rows: 0, cols: 3, pitch_mm: 125, pot_mm: 50, margin_mm: 20 }).success,
    ).toBe(false);
  });
  test("negative pitch is rejected", () => {
    expect(
      LayoutSchema.safeParse({ type: "grid", rows: 2, cols: 3, pitch_mm: -1, pot_mm: 50, margin_mm: 20 }).success,
    ).toBe(false);
  });
  test("round_tapered requires bottom_d", () => {
    expect(ContainerSchema.safeParse({ shape: "round_tapered", dims_mm: { top_d: 300, h: 360 } }).success).toBe(false);
  });
  test("round defaults bottom_d to top_d", () => {
    const r = ContainerSchema.safeParse({ shape: "round", dims_mm: { top_d: 300, h: 360 } });
    expect(r.success).toBe(true);
    expect(r.data?.dims_mm).toEqual({ top_d: 300, bottom_d: 300, h: 360 });
  });
});

describe("siteLabel", () => {
  const grid = (rows: number, cols: number) => ({
    type: "grid" as const,
    rows,
    cols,
    pitch_mm: 125,
    pot_mm: 50,
    margin_mm: 20,
  });
  test("labels spots in plain words", () => {
    expect(siteLabel(grid(2, 3), "R1C2")).toBe("Row 1 · spot 2");
    expect(siteLabel(grid(1, 4), "R1C3")).toBe("Spot 3");
    expect(siteLabel(grid(3, 1), "R2C1")).toBe("Slot 2");
    expect(siteLabel({ type: "single" }, "S1")).toBe("");
  });
});
