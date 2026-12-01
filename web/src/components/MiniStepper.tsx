import { useEffect, useRef, useState } from "react";
import { strings } from "../strings";
import { useWide } from "../useWide";
import { clampInt, typedNumberHandlers } from "./typedNumber";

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
        aria-label={strings.fields.less(label)}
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
        aria-label={strings.fields.more(label)}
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
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (document.activeElement !== inputRef.current) setText(String(value));
  }, [value]);
  if (!wide) return <MiniStepper {...props} />;
  const commit = () => {
    const n = clampInt(text, value, min, max);
    setText(String(n));
    if (n !== value) onChange(n);
  };
  const current = clampInt(text, value, min, max);
  return (
    <label className="number-typed">
      <input
        ref={inputRef}
        type="text"
        inputMode="numeric"
        aria-label={label}
        disabled={disabled}
        value={text}
        maxLength={3}
        {...typedNumberHandlers({
          value: text,
          fallback: value,
          min,
          max,
          onText: setText,
          onCommit: commit,
        })}
      />
      <span className="muted">{props.unit ?? (current === 1 ? strings.fields.day : strings.fields.days)}</span>
    </label>
  );
}
