import { useState } from "react";
import { cleanAlias } from "../lib/aliases";
import { strings } from "../strings";
import { Fold } from "./Fold";
import { Icon } from "./icons";

/**
 * A folded "Other names" section for an edit form: the names as chips, one field to add more. Enter, a comma or
 * leaving the field adds the typed name; a refused one says why in place. The form decides when to send the list.
 */
export function OtherNames({
  value,
  onChange,
  ownName,
}: {
  value: string[];
  onChange: (next: string[]) => void;
  /** The thing's current name: it cannot also be one of its other names. */
  ownName: string;
}) {
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);

  const commit = (text: string) => {
    const r = cleanAlias(text, value, ownName);
    if (r.ok) {
      onChange([...value, r.value]);
      setDraft("");
      setError(null);
    } else {
      setError(r.error);
      if (r.error === null) setDraft("");
    }
  };

  return (
    <Fold
      className="fold-form"
      label={strings.aliases.otherNames}
      meta={value.length > 0 ? strings.aliases.summary(value.length) : undefined}
    >
      {value.length > 0 && (
        <ul className="alias-chips">
          {value.map((a) => (
            <li key={a} className="alias-chip">
              <span>{a}</span>
              <button
                type="button"
                aria-label={strings.aliases.remove(a)}
                onClick={() => onChange(value.filter((x) => x !== a))}
              >
                <Icon name="close" size={14} />
              </button>
            </li>
          ))}
        </ul>
      )}
      <input
        className="alias-input"
        type="text"
        aria-label={strings.aliases.add}
        placeholder={strings.aliases.placeholder}
        value={draft}
        aria-invalid={error ? true : undefined}
        onChange={(e) => {
          const t = e.target.value;
          if (t.endsWith(",")) commit(t.slice(0, -1));
          else {
            setDraft(t);
            setError(null);
          }
        }}
        onKeyDown={(e) => {
          if (e.key !== "Enter") return;
          e.preventDefault();
          commit(draft);
        }}
        onBlur={() => draft.trim() && commit(draft)}
      />
      {error && (
        <p role="alert" className="form-error">
          {error}
        </p>
      )}
    </Fold>
  );
}
