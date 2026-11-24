import {
  type Container,
  ContainerSchema,
  type Layout,
  LayoutSchema,
  layoutFitErrors,
  siteKeys,
} from "@hydrocore/shared";
import { strings } from "../strings";
import { NumberField, num, SelectField, str } from "./fields";

// ---------------------------------------------------------------------------------- drafts (form state as strings)

export type ContainerDraft = {
  shape: string;
  top_d: string;
  bottom_d: string;
  l: string;
  w: string;
  h: string;
  volume_l: string;
};
export type LayoutDraft = {
  type: string;
  rows: string;
  cols: string;
  pitch_mm: string;
  pot_mm: string;
  margin_mm: string;
};

export const emptyContainer: ContainerDraft = {
  shape: "round",
  top_d: "",
  bottom_d: "",
  l: "",
  w: "",
  h: "",
  volume_l: "",
};
export const defaultLayout: LayoutDraft = {
  type: "single",
  rows: "2",
  cols: "3",
  pitch_mm: "125",
  pot_mm: "50",
  margin_mm: "20",
};

export function containerDraft(c: Container | null): ContainerDraft {
  if (!c) return emptyContainer;
  const d = c.dims_mm as Record<string, number | undefined>;
  return {
    shape: c.shape,
    top_d: str(d.top_d),
    bottom_d: str(d.bottom_d),
    l: str(d.l),
    w: str(d.w),
    h: str(d.h),
    volume_l: str(c.volume_l),
  };
}

export function layoutDraft(l: Layout): LayoutDraft {
  if (l.type === "single") return { ...defaultLayout, type: "single" };
  return {
    type: "grid",
    rows: str(l.rows),
    cols: str(l.cols),
    pitch_mm: str(l.pitch_mm),
    pot_mm: str(l.pot_mm),
    margin_mm: str(l.margin_mm),
  };
}

const isBlank = (d: ContainerDraft) => [d.top_d, d.bottom_d, d.l, d.w, d.h, d.volume_l].every((v) => v.trim() === "");

/** undefined = no container entered; null = entered but incomplete/invalid. */
export function toContainer(d: ContainerDraft): Container | undefined | null {
  if (isBlank(d)) return undefined;
  const dims =
    d.shape === "rect"
      ? { l: num(d.l), w: num(d.w), h: num(d.h) }
      : { top_d: num(d.top_d), ...(d.bottom_d.trim() ? { bottom_d: num(d.bottom_d) } : {}), h: num(d.h) };
  const parsed = ContainerSchema.safeParse({
    shape: d.shape,
    dims_mm: dims,
    ...(d.volume_l.trim() ? { volume_l: num(d.volume_l) } : {}),
  });
  return parsed.success ? parsed.data : null;
}

export function toLayout(d: LayoutDraft): Layout | null {
  const raw =
    d.type === "single"
      ? { type: "single" }
      : {
          type: "grid",
          rows: num(d.rows),
          cols: num(d.cols),
          pitch_mm: num(d.pitch_mm),
          pot_mm: num(d.pot_mm),
          margin_mm: num(d.margin_mm),
        };
  const parsed = LayoutSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

const GRID_NEEDS_RECT = "Grid layouts need a rectangular container";

/** Live fit errors, shown before submit. */
export function fitErrors(container: Container | undefined | null, layout: Layout | null): string[] {
  if (!layout || layout.type === "single") return [];
  if (!container) return [GRID_NEEDS_RECT];
  return layoutFitErrors(container, layout);
}

// ---------------------------------------------------------------------------------- fields

export function ContainerFields({
  draft,
  set,
  volumeLabel,
  volumeHint,
}: {
  draft: ContainerDraft;
  set: (d: ContainerDraft) => void;
  volumeLabel: string;
  volumeHint?: string;
}) {
  const f = (k: keyof ContainerDraft) => (v: string) => set({ ...draft, [k]: v });
  return (
    <fieldset className="fieldset">
      <legend>{strings.container.title}</legend>
      <SelectField label={strings.container.shape} value={draft.shape} onChange={f("shape")}>
        {Object.entries(strings.container.shapes).map(([value, label]) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </SelectField>
      {draft.shape === "rect" ? (
        <div className="row-3">
          <NumberField label={strings.container.length} value={draft.l} onChange={f("l")} />
          <NumberField label={strings.container.width} value={draft.w} onChange={f("w")} />
          <NumberField label={strings.container.height} value={draft.h} onChange={f("h")} />
        </div>
      ) : (
        <div className="row-3">
          <NumberField label={strings.container.topD} value={draft.top_d} onChange={f("top_d")} />
          <NumberField label={strings.container.bottomD} value={draft.bottom_d} onChange={f("bottom_d")} />
          <NumberField label={strings.container.height} value={draft.h} onChange={f("h")} />
        </div>
      )}
      <NumberField label={volumeLabel} hint={volumeHint} value={draft.volume_l} onChange={f("volume_l")} decimal />
    </fieldset>
  );
}

export function LayoutFields({ draft, set }: { draft: LayoutDraft; set: (d: LayoutDraft) => void }) {
  const f = (k: keyof LayoutDraft) => (v: string) => set({ ...draft, [k]: v });
  return (
    <fieldset className="fieldset">
      <legend>{strings.layout.title}</legend>
      <SelectField label={strings.layout.type} value={draft.type} onChange={f("type")}>
        {Object.entries(strings.layout.types).map(([value, label]) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </SelectField>
      {draft.type === "grid" && (
        <>
          <div className="row-2">
            <NumberField label={strings.layout.rows} value={draft.rows} onChange={f("rows")} />
            <NumberField label={strings.layout.cols} value={draft.cols} onChange={f("cols")} />
          </div>
          <div className="row-3">
            <NumberField label={strings.layout.pitch} value={draft.pitch_mm} onChange={f("pitch_mm")} />
            <NumberField label={strings.layout.pot} value={draft.pot_mm} onChange={f("pot_mm")} />
            <NumberField label={strings.layout.margin} value={draft.margin_mm} onChange={f("margin_mm")} />
          </div>
        </>
      )}
    </fieldset>
  );
}

export function FitErrors({ errors }: { errors: string[] }) {
  if (errors.length === 0) return null;
  return (
    <ul className="fit-errors" role="alert">
      {errors.map((e) => (
        <li key={e}>{e}</li>
      ))}
    </ul>
  );
}

/** Grid drawn rows × cols; single as one circle. `testId` marks each site for tests. */
export function SiteMap({
  layout,
  keys = layout ? siteKeys(layout) : [],
  testId,
}: {
  layout: Layout | null;
  keys?: string[];
  testId?: string;
}) {
  if (!layout) return null;
  const cols = layout.type === "grid" ? layout.cols : 1;
  return (
    <div
      className="site-map"
      role="img"
      style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 3rem))` }}
      aria-label={strings.layout.preview}
    >
      {keys.map((k) => (
        <span key={k} className="site" data-testid={testId}>
          {k}
        </span>
      ))}
    </div>
  );
}
