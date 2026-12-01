import { useEffect, useState } from "react";
import { useWide } from "../useWide";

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

/** A number of days: the − value + pill on a phone, a typed number with its unit on a computer. */
export function DaysField(props: Props & { unit?: string }) {
  const wide = useWide();
  const { value, min, max, onChange, label, disabled } = props;
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  if (!wide) return <MiniStepper {...props} />;
  const commit = () => {
    const n = Math.min(max, Math.max(min, Number.parseInt(text, 10) || value));
    setText(String(n));
    if (n !== value) onChange(n);
  };
  const current = Number.parseInt(text, 10) || value;
  return (
    <label className="number-typed">
      <input
        type="text"
        inputMode="numeric"
        aria-label={label}
        disabled={disabled}
        value={text}
        maxLength={3}
        onChange={(e) => setText(e.target.value.replace(/\D/g, ""))}
        onFocus={(e) => e.currentTarget.select()}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
          if (e.key === "ArrowUp" || e.key === "ArrowDown") {
            e.preventDefault();
            const n = Math.min(
              max,
              Math.max(min, (Number.parseInt(text, 10) || value) + (e.key === "ArrowUp" ? 1 : -1)),
            );
            setText(String(n));
            if (n !== value) onChange(n);
          }
        }}
      />
      <span className="muted">{props.unit ?? (current === 1 ? "day" : "days")}</span>
    </label>
  );
}
