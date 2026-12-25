import { type CSSProperties, type ReactNode, useId } from "react";

/** Choose one by its picture: a color scheme, how a photo fits, how a plant looks. */
export function Tiles<T extends string>({
  label,
  value,
  options,
  onChange,
  columns,
}: {
  label: string;
  /** null: nothing chosen yet. */
  value: T | null;
  options: { value: T; label: string; picture: ReactNode }[];
  onChange: (value: T) => void;
  /** Side by side where there is room; at most three on a phone. */
  columns: number;
}) {
  const name = useId();
  return (
    <div
      className="part-tiles"
      role="radiogroup"
      aria-label={label}
      style={{ "--columns": columns, "--columns-phone": Math.min(columns, 3) } as CSSProperties}
    >
      {options.map((o) => (
        <label key={o.value} className="part-tile">
          <input
            type="radio"
            name={name}
            value={o.value}
            checked={value === o.value}
            onChange={() => onChange(o.value)}
          />
          <span className="part-tile-picture" aria-hidden="true">
            {o.picture}
          </span>
          <span>{o.label}</span>
        </label>
      ))}
    </div>
  );
}
