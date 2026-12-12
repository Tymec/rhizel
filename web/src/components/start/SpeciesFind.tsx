import { useState } from "react";
import { Link } from "react-router";
import type { SpeciesView } from "../../api/queries";
import { normalize } from "../../search";
import { strings } from "../../strings";
import { TextField } from "../fields";

const S = strings.shortAdd;
const MAX = 3;

/** Common names first (starts-with before contains), Latin names after; with no text, the first few. */
export function suggest(list: SpeciesView[], query: string): SpeciesView[] {
  const q = normalize(query.trim());
  if (!q) return list.slice(0, MAX);
  const rank = (s: SpeciesView): number => {
    const common = normalize(s.names.common);
    const latin = s.names.latin ? normalize(s.names.latin) : "";
    if (common.startsWith(q) || common.split(/\s+/).some((w) => w.startsWith(q))) return 0;
    if (common.includes(q)) return 1;
    return latin.includes(q) ? 2 : 3;
  };
  return list
    .map((s) => ({ s, r: rank(s) }))
    .filter((x) => x.r < 3)
    .sort((a, b) => a.r - b.r || a.s.names.common.localeCompare(b.s.names.common))
    .slice(0, MAX)
    .map((x) => x.s);
}

/**
 * "What is it?": a search box with up to three suggestion chips and "Not in the list" (the new-species page, which
 * hands the species back). Once picked it shows the name with Change.
 */
export function SpeciesFind({
  species,
  value,
  onPick,
  notInListTo,
  notInListState,
  onNotInList,
}: {
  species: SpeciesView[];
  /** The picked species id, "" while none. */
  value: string;
  onPick: (id: string) => void;
  notInListTo: string;
  notInListState?: unknown;
  onNotInList?: () => void;
}) {
  const [query, setQuery] = useState("");
  const picked = species.find((s) => s.id === value);
  if (picked) {
    return (
      <div className="field">
        <span className="field-label">{S.what}</span>
        <div className="species-picked">
          <b>{picked.names.common}</b>
          <button type="button" className="link-button" onClick={() => onPick("")}>
            {S.change}
          </button>
        </div>
      </div>
    );
  }
  const found = suggest(species, query);
  return (
    <div className="stack-tight">
      <TextField label={S.what} required value={query} onChange={setQuery} />
      <div className="picker-chips start-chips" role="radiogroup" aria-label={S.what}>
        {found.map((s) => (
          <button
            key={s.id}
            type="button"
            role="radio"
            aria-checked={false}
            className="picker-chip"
            onClick={() => {
              setQuery("");
              onPick(s.id);
            }}
          >
            {s.names.common}
          </button>
        ))}
        <Link className="picker-chip" to={notInListTo} state={notInListState} onClick={onNotInList}>
          {S.notInList}
        </Link>
      </div>
    </div>
  );
}
