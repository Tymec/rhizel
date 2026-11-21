import { z } from "zod";

const mm = z.number().int().positive();

const levelMarks = z.object({ low: mm.optional(), critical: mm.optional() });

const containerCommon = {
  /** Free-water volume for water-holding types; pot size for soil_pot. */
  volume_l: z.number().positive().optional(),
  fill_mark_mm: mm.optional(),
  level_marks_mm: levelMarks.optional(),
};

export const ContainerSchema = z.discriminatedUnion("shape", [
  z.object({
    shape: z.literal("round"),
    dims_mm: z
      .object({ top_d: mm, bottom_d: mm.optional(), h: mm })
      .transform(({ top_d, bottom_d, h }) => ({ top_d, bottom_d: bottom_d ?? top_d, h })),
    ...containerCommon,
  }),
  z.object({
    shape: z.literal("round_tapered"),
    dims_mm: z.object({ top_d: mm, bottom_d: mm, h: mm }),
    ...containerCommon,
  }),
  z.object({
    shape: z.literal("rect"),
    dims_mm: z.object({ l: mm, w: mm, h: mm }),
    ...containerCommon,
  }),
]);
export type Container = z.output<typeof ContainerSchema>;
export type ContainerInput = z.input<typeof ContainerSchema>;

export const LayoutSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("single") }),
  z.object({
    type: z.literal("grid"),
    rows: z.number().int().min(1).max(20),
    cols: z.number().int().min(1).max(20),
    pitch_mm: mm,
    pot_mm: mm,
    margin_mm: z.number().int().nonnegative(),
  }),
]);
export type Layout = z.infer<typeof LayoutSchema>;

/** A site key in plain words: "Row 1 · spot 2", "Spot 3" (one row), "Slot 2" (one column), "" (single). */
export function siteLabel(layout: Layout, key: string): string {
  if (layout.type === "single") return "";
  const m = /^R(\d+)C(\d+)$/.exec(key);
  if (!m) return key;
  const [, r, c] = m;
  if (layout.rows === 1) return `Spot ${c}`;
  if (layout.cols === 1) return `Slot ${r}`;
  return `Row ${r} · spot ${c}`;
}

export function siteKeys(layout: Layout): string[] {
  if (layout.type === "single") return ["S1"];
  const keys: string[] = [];
  for (let r = 1; r <= layout.rows; r++) {
    for (let c = 1; c <= layout.cols; c++) keys.push(`R${r}C${c}`);
  }
  return keys;
}

/** Empty array = the layout fits the container. */
export function layoutFitErrors(container: Container, layout: Layout): string[] {
  if (layout.type === "single") return [];
  if (container.shape !== "rect") return ["Grid layouts need a rectangular container"];
  const span = (n: number) => (n - 1) * layout.pitch_mm + layout.pot_mm + 2 * layout.margin_mm;
  const along = span(layout.cols); // cols run along l
  const across = span(layout.rows); // rows run along w
  const { l, w } = container.dims_mm;
  if (along > l || across > w) {
    return [`Grid is ${along} × ${across} mm but the container is ${l} × ${w} mm`];
  }
  return [];
}
