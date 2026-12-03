import { useEffect, useRef, useState } from "react";
import { strings } from "../strings";

type Props = {
  id: string;
  label: string;
  value: number;
  onChange: (v: number) => void;
  step: number;
  min: number;
  max: number;
  unit?: string;
  hint?: string;
  decimals?: 0 | 1;
  quick?: number[];
};

/** Big − / + stepper with click-to-type editing, optional target hint, and quick-add chips (UI design §5, §11.1). */
export function Stepper({ id, label, value, onChange, step, min, max, unit, hint, decimals = 0, quick }: Props) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const round = (v: number) => Math.round(v * 10 ** decimals) / 10 ** decimals;
  const set = (v: number) => onChange(round(Math.min(max, Math.max(min, v))));

  useEffect(() => {
    if (editing) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [editing]);

  const startEdit = () => {
    setDraft(value.toFixed(decimals));
    setEditing(true);
  };
  const commit = () => {
    setEditing(false);
    const parsed = Number.parseFloat(draft.replace(",", "."));
    if (Number.isFinite(parsed)) set(parsed);
  };

  return (
    <div className="stepper-field">
      <div className="stepper-head">
        <div className="field-label" id={`${id}-label`}>
          {label}
        </div>
      </div>
      <div className="stepper" role="group" aria-labelledby={`${id}-label`}>
        <button type="button" aria-label={`Less ${label}`} disabled={value <= min} onClick={() => set(value - step)}>
          −
        </button>
        {editing ? (
          <input
            ref={inputRef}
            type="text"
            inputMode={decimals > 0 ? "decimal" : "numeric"}
            aria-labelledby={`${id}-label`}
            className="stepper-input tabular"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                commit();
              } else if (e.key === "Escape") {
                e.stopPropagation();
                setEditing(false);
              }
            }}
          />
        ) : (
          <span className="stepper-val-wrap">
            <span
              className="stepper-value tabular"
              data-testid={`stepper-${id}-value`}
              role="spinbutton"
              tabIndex={0}
              aria-labelledby={`${id}-label`}
              aria-valuenow={value}
              aria-valuetext={unit ? `${value.toFixed(decimals)} ${unit}` : undefined}
              aria-valuemin={min}
              aria-valuemax={max}
              aria-live="polite"
              title={strings.fields.clickToType}
              onClick={startEdit}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  startEdit();
                } else if (e.key === "ArrowUp") {
                  e.preventDefault();
                  set(value + step);
                } else if (e.key === "ArrowDown") {
                  e.preventDefault();
                  set(value - step);
                }
              }}
            >
              {value.toFixed(decimals)}
            </span>
            {unit && <span className="stepper-unit">{unit}</span>}
          </span>
        )}
        <button type="button" aria-label={`More ${label}`} disabled={value >= max} onClick={() => set(value + step)}>
          +
        </button>
      </div>
      {hint && <div className="stepper-hint tabular">{hint}</div>}
      {quick && (
        <div className="quick-chips">
          {quick.map((q) => (
            <button key={q} type="button" onClick={() => set(value + q)}>
              {q > 0 ? `+${q}` : `−${-q}`}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
