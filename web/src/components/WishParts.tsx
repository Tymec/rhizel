import {
  type WishForm as Form,
  fromLabel,
  todayIn,
  WISH_FORMS,
  WISH_MESSAGES,
  type WishView,
  wishName,
} from "@rhizel/shared";
import { useId, useState } from "react";
import { Link } from "react-router";
import { useSettings } from "../api/careQueries";
import { useSpeciesIcons, useSpeciesList } from "../api/queries";
import { useSingleFlight } from "../api/singleFlight";
import { useCreateWish, useDeleteWish, usePatchWish, useWishBack } from "../api/wishQueries";
import { useOnline } from "../offline/online";
import { strings } from "../strings";
import { monthYear } from "../strings/packets";
import { useToday } from "./care/careWords";
import { TextArea, TextField } from "./fields";
import { Badge, Row } from "./kit";
import { PlantIcon } from "./PlantIcon";
import { errorText, SaveForm } from "./SaveForm";
import { Sheet } from "./Sheet";
import { Skeleton } from "./Skeleton";

const S = strings.wishes;
const MONTHS = strings.dates.months;
const MONTHS_SHORT = strings.dates.monthsShort;

/** "24 Nov" for the day a wish was got, in the Settings timezone. */
function useGotDay(): (gotAt: string) => string {
  const tz = useSettings().data?.timezone;
  return (gotAt) => {
    const d = todayIn(tz, new Date(gotAt));
    return `${Number(d.slice(8, 10))} ${MONTHS_SHORT[Number(d.slice(5, 7)) - 1]}`;
  };
}

/** The species (or the text the grower wrote), shown only under a cultivar. */
function speciesPart(w: WishView, common: (id: string) => string): string | null {
  if (!w.cultivar) return null;
  return w.species_id ? common(w.species_id) : w.species_text;
}

export function WishRow({ w, common, onOpen }: { w: WishView; common: (id: string) => string; onOpen: () => void }) {
  const iconOf = useSpeciesIcons();
  const today = useToday();
  const gotDay = useGotDay();
  const name = wishName(w, common);
  const sub = [
    speciesPart(w, common),
    S.kinds[w.form],
    ...(w.got_at
      ? [S.gotOn(gotDay(w.got_at)), w.got_packet_id ? S.nowPacket : w.got_plant_id ? S.nowPlant : null]
      : [w.source]),
  ].filter(Boolean);
  return (
    <Row
      onClick={onOpen}
      lead={<PlantIcon icon={w.species_id ? iconOf(w.species_id) : "seedling"} label={name} />}
      title={name}
      sub={sub.join(" · ")}
      side={!w.ready && !w.got_at && w.from_month && <Badge tone="plain">{fromLabel(w.from_month, today)}</Badge>}
    />
  );
}

/** "YYYY-MM" or "": a month and a year, or a button to add one. Years run from this year to three ahead. */
export function MonthField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const today = useToday();
  const id = useId();
  const now = Number(today.slice(0, 4));
  if (!value)
    return (
      <div className="field">
        <span className="field-label">{S.fields.from}</span>
        <button type="button" className="link-button" onClick={() => onChange(today.slice(0, 7))}>
          {S.fields.addFrom}
        </button>
      </div>
    );
  const [y, m] = value.split("-").map(Number) as [number, number];
  const years = [now, now + 1, now + 2, now + 3];
  if (!years.includes(y)) years.unshift(y);
  const set = (year: number, month: number) => onChange(`${year}-${String(month).padStart(2, "0")}`);
  return (
    <fieldset className="field month-field">
      <legend className="field-label">{S.fields.from}</legend>
      <div className="month-field-row">
        <select
          id={`${id}-m`}
          aria-label={S.fields.month}
          value={String(m)}
          onChange={(e) => set(y, Number(e.target.value))}
        >
          {MONTHS.map((name, i) => (
            <option key={name} value={String(i + 1)}>
              {name}
            </option>
          ))}
        </select>
        <select
          id={`${id}-y`}
          aria-label={S.fields.year}
          value={String(y)}
          onChange={(e) => set(Number(e.target.value), m)}
        >
          {years.map((year) => (
            <option key={year} value={String(year)}>
              {year}
            </option>
          ))}
        </select>
        <button type="button" className="link-button" onClick={() => onChange("")}>
          {S.fields.removeFrom}
        </button>
      </div>
    </fieldset>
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

const linkOk = (s: string) => s.trim() === "" || /^https?:\/\/\S+$/i.test(s.trim());

/** Add or edit a wish. The species is typed: a name from the species list links it, anything else stays text. */
export function WishForm({ wish, onDone }: { wish?: WishView; onDone: (w: WishView) => void }) {
  const create = useCreateWish();
  const patch = usePatchWish(wish?.id ?? "");
  const species = useSpeciesList();
  const listId = useId();
  const inputId = useId();
  const common = (id: string) => species.data?.find((s) => s.id === id)?.names.common ?? id;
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
    const t = text.trim().toLowerCase();
    return t ? species.data?.find((s) => s.names.common.toLowerCase() === t) : undefined;
  };
  // The species names fill the field and decide the link: wait for them.
  if (species.error) return <p className="form-error">{errorText(species.error)}</p>;
  if (!species.data) return <Skeleton kind="cards" rows={1} />;
  return (
    <SaveForm
      initial={initial}
      submitLabel={wish ? S.save : S.add}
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
            <label htmlFor={inputId}>{S.fields.species}</label>
            <input
              id={inputId}
              list={listId}
              autoComplete="off"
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
                    name="wish-form"
                    checked={d.form === f}
                    disabled={!!wish?.got_at && f !== wish.form}
                    onChange={() => set({ ...d, form: f })}
                  />
                  <span>{S.forms[f]}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <TextField label={S.fields.source} value={d.source} onChange={(source) => set({ ...d, source })} />
          <MonthField value={d.from} onChange={(from) => set({ ...d, from })} />
          <TextField
            label={S.fields.link}
            value={d.link}
            placeholder="https://"
            hint={linkOk(d.link) ? undefined : WISH_MESSAGES.badLink}
            onChange={(link) => set({ ...d, link })}
          />
          <TextArea label={S.fields.notes} value={d.notes} onChange={(notes) => set({ ...d, notes })} />
        </>
      )}
    />
  );
}

/**
 * Got it with a species that isn't in the list yet (packets and plants need one): the species the grower typed, and a
 * link to the new-species form with it filled in that comes back to `back` with the new species picked.
 */
export function WishSpeciesHint({ wish: w, back }: { wish: WishView; back: string }) {
  if (w.species_id) return null;
  // The typed species is the name to add, never the cultivar; a cultivar-only wish gets an empty new-species form.
  const text = w.species_text;
  const to = `/settings/species/new?${text ? `common=${encodeURIComponent(text)}&` : ""}back=${encodeURIComponent(back)}`;
  return (
    <div className="wish-species-hint">
      {text && <small className="muted">{S.youWrote(text)}</small>}
      <Link to={to}>{text ? S.addAsSpecies(text) : strings.species.add}</Link>
    </div>
  );
}

/** A wish: its fields, the link, and Got it / Edit / Remove (a got one: what it became and Put back). */
export function WishSheet({
  wish: w,
  onClose,
  onGotIt,
  onEdit,
}: {
  wish: WishView;
  onClose: () => void;
  onGotIt: (w: WishView) => void;
  onEdit: () => void;
}) {
  const species = useSpeciesList();
  const gotDay = useGotDay();
  const online = useOnline();
  const back = useSingleFlight(useWishBack(w.id));
  const del = useSingleFlight(useDeleteWish(w.id));
  const [asking, setAsking] = useState(false);
  const common = (id: string) => species.data?.find((s) => s.id === id)?.names.common ?? id;
  const name = wishName(w, common);
  const sub = [speciesPart(w, common), S.kinds[w.form]].filter(Boolean).join(" · ");
  const error = back.error ?? del.error;
  const became = w.got_packet_id
    ? { to: `/packets/${w.got_packet_id}`, text: S.gotPacket(name) }
    : w.got_plant_id
      ? { to: `/plants/${w.got_plant_id}`, text: S.gotPlant(name) }
      : null;
  return (
    <Sheet open title={name} sub={sub} onClose={onClose}>
      <div className="stack-tight">
        {w.got_at && (
          <p className="wish-got">
            {S.gotLine(gotDay(w.got_at))}
            {became && (
              <>
                {" · "}
                <Link to={became.to}>{became.text}</Link>
              </>
            )}
          </p>
        )}
        <dl className="packet-details wish-details">
          {(w.species_id || w.species_text) && (
            <>
              <dt>{S.fields.species}</dt>
              <dd>{w.species_id ? common(w.species_id) : `${w.species_text} ${S.notInSpecies}`}</dd>
            </>
          )}
          {w.source && (
            <>
              <dt>{S.fields.source}</dt>
              <dd>{w.source}</dd>
            </>
          )}
          {w.from_month && !w.got_at && (
            <>
              <dt>{S.fields.from}</dt>
              <dd>{monthYear(`${w.from_month}-01`)}</dd>
            </>
          )}
          {w.notes && (
            <>
              <dt>{S.fields.notes}</dt>
              <dd>{w.notes}</dd>
            </>
          )}
        </dl>
        {w.link && linkOk(w.link) && (
          <a className="button-soft as-link" href={w.link} target="_blank" rel="noopener noreferrer">
            {S.openLink}
          </a>
        )}
        {error && (
          <p className="form-error" role="alert">
            {errorText(error)}
          </p>
        )}
        {w.got_at ? (
          <button
            type="button"
            className="button-main"
            disabled={!online || back.isPending}
            onClick={() => back.mutate(undefined)}
          >
            {S.putBack}
          </button>
        ) : (
          <>
            <button type="button" className="button-main" onClick={() => onGotIt(w)}>
              {S.gotIt}
            </button>
            <button type="button" className="button-soft" onClick={onEdit}>
              {S.edit}
            </button>
          </>
        )}
        {asking ? (
          <div className="card stack-tight">
            <p>{S.removeAsk(name)}</p>
            <button
              type="button"
              className="button-danger"
              disabled={!online || del.isPending}
              onClick={() => del.mutate(undefined, { onSuccess: onClose })}
            >
              {S.removeConfirm}
            </button>
            <button type="button" className="button-soft" onClick={() => setAsking(false)}>
              {strings.actions.cancel}
            </button>
          </div>
        ) : (
          <button type="button" className="button-danger" onClick={() => setAsking(true)}>
            {S.remove}
          </button>
        )}
      </div>
    </Sheet>
  );
}
