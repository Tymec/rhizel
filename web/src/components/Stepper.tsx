type Props = {
  id: string;
  label: string;
  value: number;
  onChange: (v: number) => void;
  step: number;
  min: number;
  max: number;
  unit?: string;
  decimals?: 0 | 1;
  quick?: number[];
};

/** Big − / + stepper with quick-add chips (UI design §5). */
export function Stepper({ id, label, value, onChange, step, min, max, unit, decimals = 0, quick }: Props) {
  const round = (v: number) => Math.round(v * 10 ** decimals) / 10 ** decimals;
  const set = (v: number) => onChange(round(Math.min(max, Math.max(min, v))));
  return (
    <div className="stepper-field">
      <div className="field-label" id={`${id}-label`}>
        {label}
      </div>
      <div className="stepper" role="group" aria-labelledby={`${id}-label`}>
        <button type="button" aria-label={`Less ${label}`} disabled={value <= min} onClick={() => set(value - step)}>
          −
        </button>
        <output className="stepper-value tabular" data-testid={`stepper-${id}-value`} aria-live="polite">
          {value.toFixed(decimals)}
          {unit && <small>{unit}</small>}
        </output>
        <button type="button" aria-label={`More ${label}`} disabled={value >= max} onClick={() => set(value + step)}>
          +
        </button>
      </div>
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
