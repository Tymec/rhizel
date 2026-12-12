import { useState } from "react";
import { Link } from "react-router";
import type { SpeciesView } from "../../api/queries";
import { normalize } from "../../search";
import { strings } from "../../strings";
import { TextField } from "../fields";

const S = strings.shortAdd;
const MAX = 3;

/**
 * Common names first (starts-with before contains), Latin names after. With no text: the kinds the grower already
 * has (`grown`, most plants first), then the first few of the list.
 */
export function suggest(list: SpeciesView[], query: string, grown: readonly string[] = []): SpeciesView[] {
  const q = normalize(query.trim());
  if (!q) {
    const mine = grown.flatMap((id) => list.find((s) => s.id === id) ?? []);
    return [...mine, ...list.filter((s) => !grown.includes(s.id))].slice(0, MAX);
  }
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
 * takes the typed name along and hands the species back). Enter picks the first chip; text that is typed but not
 * picked says so under the box, because the form can't be saved until a kind is picked. Once picked it shows the
 * name with Change.
 */
export function SpeciesFind({
  species,
  value,
  grown,
  onPick,
  notInListTo,
  notInListState,
  onNotInList,
  notInListHere,
}: {
  species: SpeciesView[];
  /** The picked species id, "" while none. */
  value: string;
  /** Species ids the grower already has, most plants first: the suggestions before anything is typed. */
  grown?: readonly string[];
  onPick: (id: string) => void;
  /** Where "Not in the list" goes, given what was typed. */
  notInListTo: (typed: string) => string;
  notInListState?: unknown;
  onNotInList?: () => void;
  /** In a dialog: "Not in the list" opens the kind form there (with what was typed) instead of going to its page. */
  notInListHere?: (typed: string) => void;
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
  const typed = query.trim();
  const found = suggest(species, query, grown);
  const pick = (id: string) => {
    setQuery("");
    onPick(id);
  };
  return (
    <div className="stack-tight">
      <TextField
        label={S.what}
        required
        placeholder={S.whatExample}
        hint={typed ? (found.length ? S.pickOne : S.noMatch(typed)) : undefined}
        value={query}
        onChange={setQuery}
        onKeyDown={(e) => {
          if (e.key !== "Enter") return;
          // Enter takes the first suggestion instead of trying to save a form that has no kind yet.
          e.preventDefault();
          if (typed && found[0]) pick(found[0].id);
        }}
      />
      <div className="picker-chips start-chips" role="radiogroup" aria-label={S.what}>
        {found.map((s) => (
          <button
            key={s.id}
            type="button"
            role="radio"
            aria-checked={false}
            className="picker-chip"
            onClick={() => pick(s.id)}
          >
            {s.names.common}
          </button>
        ))}
        <Link
          className="picker-chip"
          to={notInListTo(typed)}
          state={notInListState}
          onClick={(e) => {
            if (notInListHere) {
              e.preventDefault();
              notInListHere(typed);
            } else onNotInList?.();
          }}
        >
          {S.notInList}
        </Link>
      </div>
    </div>
  );
}
