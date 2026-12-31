import { useId } from "react";

/** Choose one, when the answers need words of their own. Two or three short words: Segmented. */
export function Options<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { value: T; label: string; text?: string }[];
  onChange: (value: T) => void;
}) {
  const name = useId();
  return (
    <div className="kit-card part-options" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <label key={o.value} className="part-option">
          <input
            type="radio"
            name={name}
            value={o.value}
            checked={value === o.value}
            onChange={() => onChange(o.value)}
          />
          <span>
            {o.label}
            {o.text && <small>{o.text}</small>}
          </span>
        </label>
      ))}
    </div>
  );
}
