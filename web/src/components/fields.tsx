import { type KeyboardEvent, type ReactNode, useId } from "react";

type Base = { label: string; hint?: string; required?: boolean };

export function TextField({
  label,
  hint,
  required,
  value,
  onChange,
  type = "text",
  invalid,
  unit,
  ...rest
}: Base & {
  value: string;
  onChange: (v: string) => void;
  type?: "text" | "number";
  /** The hint is an error: marks the input invalid. */
  invalid?: boolean;
  inputMode?: "decimal" | "numeric";
  autoFocus?: boolean;
  placeholder?: string;
  maxLength?: number;
  onBlur?: () => void;
  onKeyDown?: (e: KeyboardEvent<HTMLInputElement>) => void;
  disabled?: boolean;
  /** The sheet it opens in focuses it first. */
  focusFirst?: boolean;
  /** Shown after the box ("W", "h/day"). */
  unit?: string;
  /** On the input itself (a topic or a path in monospace). */
  className?: string;
}) {
  const id = useId();
  const { focusFirst, ...attrs } = rest;
  const input = (
    <input
      id={id}
      type={type}
      value={value}
      data-autofocus={focusFirst || undefined}
      aria-required={required || undefined}
      aria-describedby={hint ? `${id}-hint` : undefined}
      aria-invalid={invalid || undefined}
      onChange={(e) => onChange(e.target.value)}
      {...attrs}
    />
  );
  return (
    <div className="field">
      <label htmlFor={id} className={required ? "field-req" : undefined}>
        {label}
      </label>
      {unit ? (
        <div className="field-unit">
          {input}
          <span className="muted">{unit}</span>
        </div>
      ) : (
        input
      )}
      {hint && (
        <small id={`${id}-hint`} className="muted">
          {hint}
        </small>
      )}
    </div>
  );
}

export function NumberField(
  props: Base & {
    value: string;
    onChange: (v: string) => void;
    decimal?: boolean;
    unit?: string;
    /** The hint is an error: marks the input invalid. */
    invalid?: boolean;
  },
) {
  const { decimal, ...rest } = props;
  return <TextField {...rest} type="text" inputMode={decimal ? "decimal" : "numeric"} />;
}

export function SelectField({
  label,
  hint,
  required,
  value,
  onChange,
  children,
  disabled,
}: Base & {
  value: string;
  onChange: (v: string) => void;
  children: ReactNode;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id} className={required ? "field-req" : undefined}>
        {label}
      </label>
      <select
        id={id}
        value={value}
        disabled={disabled}
        aria-required={required || undefined}
        onChange={(e) => onChange(e.target.value)}
      >
        {children}
      </select>
      {hint && <small className="muted">{hint}</small>}
    </div>
  );
}

export function TextArea({
  label,
  required,
  value,
  onChange,
  rows = 3,
}: Base & { value: string; onChange: (v: string) => void; rows?: number }) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id} className={required ? "field-req" : undefined}>
        {label}
      </label>
      <textarea
        id={id}
        rows={rows}
        value={value}
        aria-required={required || undefined}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}

/** "" → undefined, "12" → 12, "1,5" → 1.5, junk → NaN (so validation fails). */
export const num = (s: string): number | undefined => (s.trim() === "" ? undefined : Number(s.replace(",", ".")));
export const str = (n: number | null | undefined): string => (n === undefined || n === null ? "" : String(n));
