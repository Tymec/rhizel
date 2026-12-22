import { type RangePreset, rangeFor } from "@rhizel/shared";
import { useState } from "react";
import type { CostRange } from "../../api/costQueries";
import { strings } from "../../strings";
import { useToday } from "../care/careWords";
import { DateField } from "../DateField";
import { Sheet } from "../Sheet";
import { detailOf } from "./rangeWords";

const PRESETS: RangePreset[] = ["this_month", "last_month", "last_3_months", "last_12_months", "this_year", "all"];

/** The range picker (PhoneRange board): presets apply at once, Custom… opens From/To and Show. */
export function RangeSheet({
  open,
  range,
  from,
  to,
  onPick,
  onClose,
}: {
  open: boolean;
  range: RangePreset;
  /** The shown range's own dates, the starting point of a custom one. */
  from: string | null;
  to: string;
  onPick: (r: CostRange) => void;
  onClose: () => void;
}) {
  // The grower's today (Settings timezone), like the server's ranges.
  const today = useToday();
  const detail = (p: RangePreset) => {
    const r = rangeFor(p, today);
    return detailOf(p, r.from, r.to, { picker: true });
  };
  const [custom, setCustom] = useState(range === "custom");
  const [f, setF] = useState(from ?? `${today.slice(0, 7)}-01`);
  const [t, setT] = useState(to);
  return (
    <Sheet
      open={open}
      title={strings.costs.title}
      sub={strings.costs.range.show}
      onClose={onClose}
      footer={
        custom ? (
          <button
            type="button"
            className="button-main"
            disabled={f > t}
            onClick={() => onPick({ preset: "custom", from: f, to: t })}
          >
            {strings.costs.range.show}
          </button>
        ) : undefined
      }
    >
      <div className="range-opts">
        {PRESETS.map((p) => (
          <button
            key={p}
            type="button"
            className="range-opt"
            aria-pressed={!custom && p === range}
            onClick={() => onPick(p === "this_month" ? {} : { preset: p })}
          >
            <span>{strings.costs.ranges[p]}</span>
            <span className="muted small">{detail(p)}</span>
          </button>
        ))}
        <button type="button" className="range-opt" aria-pressed={custom} onClick={() => setCustom(true)}>
          {strings.costs.ranges.custom}
        </button>
      </div>
      {custom && (
        <div className="range-custom">
          <div className="range-two">
            <DateField label={strings.costs.range.from} value={f} today={today} onChange={setF} />
            <DateField label={strings.costs.range.to} value={t} today={today} onChange={setT} />
          </div>
        </div>
      )}
    </Sheet>
  );
}
