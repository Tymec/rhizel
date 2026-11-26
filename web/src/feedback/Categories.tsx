import { FEEDBACK_CATEGORIES, type FeedbackCategory } from "@rhizel/shared";
import { useId } from "react";
import { strings } from "../strings";

const F = strings.feedback;

type Props = {
  value: FeedbackCategory | null;
  onChange: (c: FeedbackCategory) => void;
  /** Wide: stacked cards with their hint line; phone: three pills in a row. */
  wide: boolean;
};

export function Categories({ value, onChange, wide }: Props) {
  const id = useId();
  return (
    <fieldset className={wide ? "fb-kinds fb-kinds-wide" : "fb-kinds"}>
      <legend className="fb-label">{F.kind}</legend>
      {FEEDBACK_CATEGORIES.map((c, i) => {
        const { label, hint } = F.categories[c];
        return (
          <label key={c} className="fb-kind">
            <input
              type="radio"
              name={`${id}-kind`}
              value={c}
              checked={value === c}
              onChange={() => onChange(c)}
              aria-labelledby={`${id}-${c}`}
              aria-describedby={wide ? `${id}-${c}-hint` : undefined}
              data-fb-first={i === 0 ? "" : undefined}
            />
            <span id={`${id}-${c}`} className="fb-kind-label">
              {label}
            </span>
            {wide && (
              <span id={`${id}-${c}-hint`} className="fb-kind-hint">
                {hint}
              </span>
            )}
          </label>
        );
      })}
    </fieldset>
  );
}
