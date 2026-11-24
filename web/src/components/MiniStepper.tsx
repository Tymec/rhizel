type Props = {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  format: (v: number) => string;
  onChange: (v: number) => void;
  disabled?: boolean;
};

/** A small − value + pill for settings rows; the big Stepper is for logging. */
export function MiniStepper({ label, value, min, max, step = 1, format, onChange, disabled }: Props) {
  const set = (v: number) => onChange(Math.min(max, Math.max(min, v)));
  return (
    <span className="mini-stepper" role="group" aria-label={label}>
      <button
        type="button"
        aria-label={`Less ${label}`}
        disabled={disabled || value <= min}
        onClick={() => set(value - step)}
      >
        −
      </button>
      <b className="tabular" aria-live="polite">
        {format(value)}
      </b>
      <button
        type="button"
        aria-label={`More ${label}`}
        disabled={disabled || value >= max}
        onClick={() => set(value + step)}
      >
        +
      </button>
    </span>
  );
}
