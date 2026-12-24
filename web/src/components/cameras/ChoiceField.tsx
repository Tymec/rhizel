import { type FormEvent, useEffect, useId, useState } from "react";
import { strings } from "../../strings";
import { Segmented } from "../kit";

const S = strings.cameras.options;

export type Custom = {
  unit: string;
  /** The limits in words. */
  limits: string;
  min: number;
  max: number;
  /** How many of the value's units one of the field's is; with it the field takes decimals. */
  scale?: number;
};

/** A row of choices ending in Custom, which opens a number field with its limits. */
export function ChoiceField({
  label,
  line,
  value,
  choices,
  custom,
  failed,
  onChange,
}: {
  label: string;
  line?: string;
  value: number;
  choices: readonly { value: number; label: string }[];
  custom: Custom;
  /** The last change didn't save: the control goes back to what is saved. */
  failed?: unknown;
  onChange: (value: number) => void;
}) {
  const [picked, setPicked] = useState(false);
  /** What is typed; null shows the saved value. */
  const [text, setText] = useState<string | null>(null);
  const [wrong, setWrong] = useState(false);
  const id = useId();
  const { scale } = custom;
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new value or a failure drops what was typed
  useEffect(() => {
    setText(null);
    setWrong(false);
  }, [value, failed]);
  useEffect(() => {
    if (failed) setPicked(false);
  }, [failed]);
  const open = picked || !choices.some((c) => c.value === value);
  const shown = text ?? String(scale ? Number((value / scale).toFixed(2)) : value);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const typed = Number(shown.trim().replace(",", "."));
    const next = scale ? Math.round(typed * scale) : typed;
    const ok = shown.trim() !== "" && Number.isInteger(next) && next >= custom.min && next <= custom.max;
    setWrong(!ok);
    if (!ok) return;
    if (next === value) setText(null);
    else onChange(next);
  };
  const error = (scale ? S.outOfRangeSize : S.outOfRange)(custom.limits);
  return (
    <div className="cam-choice">
      <span className="switch-row-text">
        <b>{label}</b>
        {line && <span className="muted small">{line}</span>}
      </span>
      <Segmented
        label={label}
        value={open ? "custom" : String(value)}
        options={[
          ...choices.map((c) => ({ value: String(c.value), label: c.label })),
          { value: "custom", label: S.custom },
        ]}
        onChange={(v) => {
          setPicked(v === "custom");
          setText(null);
          setWrong(false);
          if (v !== "custom" && Number(v) !== value) onChange(Number(v));
        }}
      />
      {open && (
        <form className="cam-custom" onSubmit={submit} noValidate>
          <input
            id={id}
            type="text"
            inputMode={scale ? "decimal" : "numeric"}
            aria-label={`${label}, ${custom.unit}`}
            aria-invalid={wrong || undefined}
            aria-describedby={`${id}-limits`}
            value={shown}
            maxLength={7}
            onChange={(e) => {
              setText(e.target.value);
              setWrong(false);
            }}
          />
          <span className="muted">{custom.unit}</span>
          <button type="submit" className="button-soft">
            {S.set}
          </button>
          <p id={`${id}-limits`} className={wrong ? "form-error" : "muted small"} role={wrong ? "alert" : undefined}>
            {wrong ? error : S.range(custom.limits)}
          </p>
        </form>
      )}
    </div>
  );
}
