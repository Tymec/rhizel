import { type WishForm as Form, WISH_FORMS, WISH_MESSAGES, type WishView } from "@rhizel/shared";
import { type ReactNode, useEffect, useId, useRef } from "react";
import { useSpeciesList } from "../api/queries";
import { useCreateWish, usePatchWish } from "../api/wishQueries";
import { strings } from "../strings";
import { useToday } from "./care/careWords";
import { TextArea, TextField } from "./fields";
import { Icon } from "./icons";
import { loadErrorText, SaveForm } from "./SaveForm";
import { SheetFooter } from "./Sheet";
import { Skeleton } from "./Skeleton";
import { commonOf, linkOk, speciesByName } from "./WishParts";

const S = strings.wishes;
const MONTHS = strings.dates.months;

const ym = (y: number, m: number) => `${y}-${String(m).padStart(2, "0")}`;

/**
 * "YYYY-MM" or "": one month from this month to the end of three years ahead, or a button to add one (next month
 * first: a wish for this month is simply ready). Adding or removing the month moves focus to what takes its place.
 */
function MonthField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const today = useToday();
  const id = useId();
  const select = useRef<HTMLSelectElement>(null);
  const add = useRef<HTMLButtonElement>(null);
  const focusNext = useRef(false);
  useEffect(() => {
    if (!focusNext.current) return;
    focusNext.current = false;
    (value ? select.current : add.current)?.focus();
  }, [value]);
  const change = (v: string) => {
    focusNext.current = true;
    onChange(v);
  };
  const [ty, tm] = today.split("-").map(Number) as [number, number];
  if (!value)
    return (
      <div className="field">
        <span className="month-label">{S.fields.from}</span>
        <button
          ref={add}
          type="button"
          className="packet-date-btn month-add"
          onClick={() => change(tm === 12 ? ym(ty + 1, 1) : ym(ty, tm + 1))}
        >
          <Icon name="plus" size={15} />
          {S.fields.addFrom}
        </button>
      </div>
    );
  const months: string[] = [];
  for (let y = ty; y <= ty + 3; y++) for (let m = y === ty ? tm : 1; m <= 12; m++) months.push(ym(y, m));
  // A stored month outside the range goes at its own end: before this month, or after the last.
  if (!months.includes(value)) {
    if (value < months[0]!) months.unshift(value);
    else months.push(value);
  }
  const label = (v: string) => `${MONTHS[Number(v.slice(5, 7)) - 1]} ${v.slice(0, 4)}`;
  return (
    <div className="field">
      <label htmlFor={id}>{S.fields.from}</label>
      <div className="month-field">
        <select ref={select} id={id} value={value} onChange={(e) => onChange(e.target.value)}>
          {months.map((v) => (
            <option key={v} value={v}>
              {label(v)}
            </option>
          ))}
        </select>
        <button type="button" className="month-clear" aria-label={S.fields.removeMonth} onClick={() => change("")}>
          <Icon name="close" size={16} />
        </button>
      </div>
    </div>
  );
}

type Values = {
  species: string;
  cultivar: string;
  form: Form;
  source: string;
  from: string;
  link: string;
  notes: string;
};

/** Add or edit a wish. The species is typed: a name from the species list links it, anything else stays text. */
export function WishForm({
  wish,
  onDone,
  renderLayout,
}: {
  wish?: WishView;
  onDone: (w: WishView) => void;
  renderLayout?: (body: ReactNode, actions: ReactNode) => ReactNode;
}) {
  const create = useCreateWish();
  const patch = usePatchWish(wish?.id ?? "");
  const species = useSpeciesList();
  const listId = useId();
  const inputId = useId();
  const formName = useId();
  const common = commonOf(species.data);
  const initial: Values = {
    species: wish ? (wish.species_id ? common(wish.species_id) : (wish.species_text ?? "")) : "",
    cultivar: wish?.cultivar ?? "",
    form: wish?.form ?? "seeds",
    source: wish?.source ?? "",
    from: wish?.from_month ?? "",
    link: wish?.link ?? "",
    notes: wish?.notes ?? "",
  };
  /** The species the text names: the wish's own while the text is untouched (names can repeat), else a match. */
  const picked = (text: string): { id: string } | undefined => {
    if (wish?.species_id && text === initial.species) return { id: wish.species_id };
    return speciesByName(species.data, text);
  };
  // The species names fill the field and decide the link: wait for them.
  if (species.error) return <p className="form-error">{loadErrorText(species.error)}</p>;
  if (!species.data) return <Skeleton kind="cards" rows={1} />;
  const layout =
    renderLayout ??
    ((body: ReactNode, actions: ReactNode) => (
      <>
        {body}
        <SheetFooter>{actions}</SheetFooter>
      </>
    ));
  return (
    <SaveForm
      initial={initial}
      submitLabel={wish ? S.save : S.add}
      renderLayout={layout}
      canSubmit={(d) => (d.species.trim() !== "" || d.cultivar.trim() !== "") && linkOk(d.link)}
      onSave={(d) => {
        const sp = picked(d.species);
        const text = sp ? "" : d.species.trim();
        if (!wish)
          return create.mutateAsync({
            ...(sp ? { species_id: sp.id } : {}),
            ...(text ? { species_text: text } : {}),
            ...(d.cultivar.trim() ? { cultivar: d.cultivar.trim() } : {}),
            form: d.form,
            ...(d.source.trim() ? { source: d.source.trim() } : {}),
            ...(d.from ? { from_month: d.from } : {}),
            ...(d.link.trim() ? { link: d.link.trim() } : {}),
            ...(d.notes.trim() ? { notes: d.notes.trim() } : {}),
          });
        return patch.mutateAsync({
          species_id: sp?.id ?? null,
          species_text: text || null,
          cultivar: d.cultivar.trim() || null,
          form: d.form,
          source: d.source.trim() || null,
          from_month: d.from || null,
          link: d.link.trim() || null,
          notes: d.notes.trim() || null,
        });
      }}
      onSaved={(w) => onDone(w as WishView)}
      render={(d, set) => (
        <>
          <div className="field">
            <label htmlFor={inputId} className={!d.cultivar.trim() ? "field-req" : undefined}>
              {S.fields.species}
            </label>
            <input
              id={inputId}
              list={listId}
              autoComplete="off"
              aria-required={!d.cultivar.trim() || undefined}
              aria-describedby={`${inputId}-hint`}
              value={d.species}
              onChange={(e) => set({ ...d, species: e.target.value })}
            />
            <datalist id={listId}>
              {species.data?.map((s) => (
                <option key={s.id} value={s.names.common} />
              ))}
            </datalist>
            <small id={`${inputId}-hint`} className="muted">
              {d.species.trim() && !picked(d.species) ? `${d.species.trim()} ${S.notInSpecies}` : S.fields.speciesHint}
            </small>
          </div>
          <TextField label={S.fields.cultivar} value={d.cultivar} onChange={(cultivar) => set({ ...d, cultivar })} />
          <fieldset className="field segmented-field">
            <legend className="field-label">{S.fields.form}</legend>
            <div className="segmented">
              {WISH_FORMS.map((f) => (
                <label key={f} className="segmented-option">
                  <input
                    type="radio"
                    className="visually-hidden"
                    name={formName}
                    checked={d.form === f}
                    disabled={!!wish?.got_at && f !== wish.form}
                    onChange={() => set({ ...d, form: f })}
                  />
                  <span>{S.forms[f]}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <div className="wish-pair">
            <TextField label={S.fields.source} value={d.source} onChange={(source) => set({ ...d, source })} />
            <MonthField value={d.from} onChange={(from) => set({ ...d, from })} />
          </div>
          <TextField
            label={S.fields.link}
            value={d.link}
            placeholder="https://"
            hint={linkOk(d.link) ? undefined : WISH_MESSAGES.badLink}
            invalid={!linkOk(d.link)}
            onChange={(link) => set({ ...d, link })}
          />
          <TextArea label={S.fields.notes} value={d.notes} onChange={(notes) => set({ ...d, notes })} />
        </>
      )}
    />
  );
}
