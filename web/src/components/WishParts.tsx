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
import { type SpeciesView, useSpeciesIcons, useSpeciesList } from "../api/queries";
import { useSingleFlight } from "../api/singleFlight";
import { useCreateWish, useDeleteWish, usePatchWish, useWishBack } from "../api/wishQueries";
import { useOnline } from "../offline/online";
import { strings } from "../strings";
import { monthYear } from "../strings/packets";
import { useWide } from "../useWide";
import { useToday } from "./care/careWords";
import { TextArea, TextField } from "./fields";
import { Icon } from "./icons";
import { Badge, Row } from "./kit";
import { PlantIcon } from "./PlantIcon";
import { errorText, SaveForm } from "./SaveForm";
import { Sheet } from "./Sheet";
import { Skeleton } from "./Skeleton";

const S = strings.wishes;
const MONTHS = strings.dates.months;
const MONTHS_SHORT = strings.dates.monthsShort;

/** The species a written name means: its common name, ignoring case (as the wish form links a typed name). */
export function speciesByName(
  list: SpeciesView[] | undefined,
  text: string | null | undefined,
): SpeciesView | undefined {
  const t = text?.trim().toLowerCase();
  return t ? list?.find((s) => s.names.common.toLowerCase() === t) : undefined;
}

/** The wish's species: its own, else the one its written name matches (a species added after the wish). */
export const wishSpeciesId = (w: WishView, list: SpeciesView[] | undefined): string | null =>
  w.species_id ?? speciesByName(list, w.species_text)?.id ?? null;

/** "24 Nov" for the day a wish was got, in the Settings timezone. */
function useGotDay(): (gotAt: string) => string {
  const tz = useSettings().data?.timezone;
  return (gotAt) => {
    const d = todayIn(tz, new Date(gotAt));
    return `${Number(d.slice(8, 10))} ${MONTHS_SHORT[Number(d.slice(5, 7)) - 1]}`;
  };
}

/** The species (or the text the grower wrote), shown only under a cultivar. */
function speciesPart(w: WishView, common: (id: string) => string, sid: string | null): string | null {
  if (!w.cultivar) return null;
  return sid ? common(sid) : w.species_text;
}

export function WishRow({ w, common, onOpen }: { w: WishView; common: (id: string) => string; onOpen: () => void }) {
  const iconOf = useSpeciesIcons();
  const sid = wishSpeciesId(w, useSpeciesList().data);
  const today = useToday();
  const gotDay = useGotDay();
  const name = wishName(w, common);
  const sub = [
    speciesPart(w, common, sid),
    S.kinds[w.form],
    ...(w.got_at
      ? [S.gotOn(gotDay(w.got_at)), w.got_packet_id ? S.nowPacket : w.got_plant_id ? S.nowPlant : null]
      : [w.source]),
  ].filter(Boolean);
  return (
    <Row
      onClick={onOpen}
      lead={<PlantIcon icon={sid ? iconOf(sid) : "seedling"} label={name} />}
      title={name}
      sub={sub.join(" · ")}
      side={!w.ready && !w.got_at && w.from_month && <Badge tone="plain">{fromLabel(w.from_month, today)}</Badge>}
    />
  );
}

const ym = (y: number, m: number) => `${y}-${String(m).padStart(2, "0")}`;

/**
 * "YYYY-MM" or "": one month from this month to the end of three years ahead, or a button to add one (next month
 * first: a wish for this month is simply ready).
 */
export function MonthField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const today = useToday();
  const id = useId();
  const [ty, tm] = today.split("-").map(Number) as [number, number];
  if (!value)
    return (
      <div className="field">
        <span className="month-label">{S.fields.from}</span>
        <button
          type="button"
          className="link-button month-add"
          onClick={() => onChange(tm === 12 ? ym(ty + 1, 1) : ym(ty, tm + 1))}
        >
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
        <select id={id} value={value} onChange={(e) => onChange(e.target.value)}>
          {months.map((v) => (
            <option key={v} value={v}>
              {label(v)}
            </option>
          ))}
        </select>
        <button type="button" className="month-clear" aria-label={S.fields.removeMonth} onClick={() => onChange("")}>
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
    return speciesByName(species.data, text);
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
          <div className="wish-pair">
            <TextField label={S.fields.source} value={d.source} onChange={(source) => set({ ...d, source })} />
            <MonthField value={d.from} onChange={(from) => set({ ...d, from })} />
          </div>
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
  const species = useSpeciesList();
  if (wishSpeciesId(w, species.data)) return null;
  // The typed species is the name to add, never the cultivar; a cultivar-only wish gets an empty new-species form.
  const text = w.species_text;
  const to = `/settings/species/new?${text ? `common=${encodeURIComponent(text)}&` : ""}back=${encodeURIComponent(back)}`;
  return (
    <div className="wish-species-hint">
      {text && <p>{S.youWrote(text)}</p>}
      <Link to={to}>{text ? S.addAsSpecies(text) : strings.species.add}</Link>
    </div>
  );
}

/**
 * A wish: its fields in one card, the link, and Got it / Edit / Remove (a got one: what it became and Put back).
 * Phones stack Open link and Got it above Edit and Remove; wide screens put them in one row, Remove on the left.
 */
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
  const iconOf = useSpeciesIcons();
  const wide = useWide();
  const gotDay = useGotDay();
  const online = useOnline();
  const back = useSingleFlight(useWishBack(w.id));
  const del = useSingleFlight(useDeleteWish(w.id));
  const [asking, setAsking] = useState(false);
  const common = (id: string) => species.data?.find((s) => s.id === id)?.names.common ?? id;
  const sid = wishSpeciesId(w, species.data);
  const name = wishName(w, common);
  const sub = [speciesPart(w, common, sid), S.kinds[w.form]].filter(Boolean).join(" · ");
  const error = back.error ?? del.error;
  const became = w.got_packet_id
    ? { to: `/packets/${w.got_packet_id}`, text: S.gotPacket(name) }
    : w.got_plant_id
      ? { to: `/plants/${w.got_plant_id}`, text: S.gotPlant(name) }
      : null;
  const details = [
    w.from_month && !w.got_at && { label: S.fields.from, value: monthYear(`${w.from_month}-01`) },
    (sid || w.species_text) && {
      label: S.fields.species,
      value: sid ? (
        common(sid)
      ) : (
        <>
          {w.species_text} <span className="muted">{S.notInSpecies}</span>
        </>
      ),
    },
    w.source && { label: S.fields.source, value: w.source },
    w.notes && { label: S.fields.notes, value: w.notes },
  ].filter((x) => !!x);

  const openLink = w.link && linkOk(w.link) && (
    <a className="button-outline wish-action" href={w.link} target="_blank" rel="noopener noreferrer">
      <Icon name="external" size={18} />
      {S.openLink}
    </a>
  );
  const main = w.got_at ? (
    <button
      type="button"
      className="button-main wish-action"
      disabled={!online || back.isPending}
      onClick={() => back.mutate(undefined)}
    >
      {S.putBack}
    </button>
  ) : (
    <button type="button" className="button-main wish-action" onClick={() => onGotIt(w)}>
      <Icon name="check" size={20} />
      {S.gotIt[w.form]}
    </button>
  );
  const edit = !w.got_at && (
    <button type="button" className="button-outline wish-action" onClick={onEdit}>
      {S.edit}
    </button>
  );
  const remove = (
    <button type="button" className="button-outline wish-action danger-text" onClick={() => setAsking(true)}>
      {S.remove}
    </button>
  );

  return (
    <Sheet
      open
      title={name}
      sub={sub}
      lead={<PlantIcon icon={sid ? iconOf(sid) : "seedling"} label={name} />}
      onClose={onClose}
    >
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
        {details.length > 0 && (
          <dl className="wish-details">
            {details.map((x) => (
              <div key={x.label} className="wish-kv">
                <dt>{x.label}</dt>
                <dd>{x.value}</dd>
              </div>
            ))}
          </dl>
        )}
        {error && (
          <p className="form-error" role="alert">
            {errorText(error)}
          </p>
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
        ) : wide ? (
          <div className="wish-actions-row">
            {remove}
            <span className="wish-actions-gap" />
            {openLink}
            {edit}
            {main}
          </div>
        ) : (
          <>
            {openLink}
            {main}
            <div className={edit ? "wish-actions-pair" : "stack-tight"}>
              {edit}
              {remove}
            </div>
          </>
        )}
      </div>
    </Sheet>
  );
}
