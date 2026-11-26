import { type WishView, wishName } from "@rhizel/shared";
import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router";
import { useSpeciesIcons, useSpeciesList } from "../api/queries";
import { useSingleFlight } from "../api/singleFlight";
import { useDeleteWish, useWishBack } from "../api/wishQueries";
import { useOnline } from "../offline/online";
import { strings } from "../strings";
import { monthYear } from "../strings/packets";
import { useWide } from "../useWide";
import { DETOUR_STATE, startDetour } from "../wishDetour";
import { Icon } from "./icons";
import { PlantIcon } from "./PlantIcon";
import { errorText } from "./SaveForm";
import { Sheet } from "./Sheet";
import { commonOf, linkOk, speciesPart, useGotDay, wishSpeciesId } from "./WishParts";

const S = strings.wishes;
/** A detail longer than this goes under its label instead of beside it. */
const LONG = 28;

/** Where a got wish's packet or plant is, with the line that names it; null when it has none (deleted since). */
function became(w: WishView, name: string): { to: string; text: string } | null {
  if (w.got_packet_id) return { to: `/packets/${w.got_packet_id}`, text: S.gotPacket(name) };
  if (w.got_plant_id) return { to: `/plants/${w.got_plant_id}`, text: S.gotPlant(name) };
  return null;
}

/**
 * A packet or plant form opened from a wish that is already got (another tab, an assistant, an old link): saving can
 * only fail, so say so and link to what it became.
 */
export function WishAlreadyGot({ wish: w }: { wish: WishView }) {
  const species = useSpeciesList();
  const name = wishName(w, commonOf(species.data));
  const to = became(w, name)?.to;
  return (
    <p className="wish-got" role="status">
      {to ? (
        <>
          {S.alreadyGotLead}
          <Link to={to}>{w.got_packet_id ? S.isNowPacket(name) : S.isNowPlant(name)}</Link>.
        </>
      ) : (
        S.alreadyGot
      )}
    </p>
  );
}

/**
 * Adding as a packet or plant with a species that isn't in the list yet (packets and plants need one): the species
 * the grower typed, and a link to the new-species form with it filled in. The species page is a normal history entry:
 * Back on it returns to this form, and saving goes back to it with the new species picked (wishDetour). `back` is
 * the fallback when the species page has no history to go back through (opened directly).
 */
export function WishSpeciesHint({ wish: w, back }: { wish: WishView; back: string }) {
  const species = useSpeciesList();
  const location = useLocation();
  if (wishSpeciesId(w, species.data)) return null;
  // The typed species is the name to add, never the cultivar; a cultivar-only wish gets an empty new-species form.
  const text = w.species_text;
  const to = `/settings/species/new?${text ? `common=${encodeURIComponent(text)}&` : ""}back=${encodeURIComponent(back)}`;
  return (
    <div className="wish-species-hint">
      {text && <p>{S.youWrote(text)}</p>}
      <Link
        to={to}
        state={DETOUR_STATE}
        onClick={() => startDetour({ key: location.key, wishId: w.id, form: w.form === "seeds" ? "packet" : "plant" })}
      >
        {text ? S.addAsSpecies(text) : strings.species.add}
      </Link>
    </div>
  );
}

/**
 * A wish: its fields in one card, the link, and Add as seed packet / plant, Edit, Remove (a got one: what it became
 * and Put back). Phones stack Open link and the main action above Edit and Remove; wide screens put them in one row,
 * Remove on the left.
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
  // Remove and Cancel swap places: focus follows to what takes the pressed button's place.
  const removeRef = useRef<HTMLButtonElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const swapped = useRef(false);
  useEffect(() => {
    if (!swapped.current) return;
    swapped.current = false;
    // Offline the confirm button is disabled and can't take focus: Cancel can.
    const confirm = confirmRef.current?.disabled ? cancelRef.current : confirmRef.current;
    (asking ? confirm : removeRef.current)?.focus();
  }, [asking]);
  const ask = (v: boolean) => {
    swapped.current = true;
    setAsking(v);
  };
  const common = commonOf(species.data);
  const sid = wishSpeciesId(w, species.data);
  const name = wishName(w, common);
  const sub = [speciesPart(w, common, sid), S.kinds[w.form]].filter(Boolean).join(" · ");
  const error = back.error ?? del.error;
  const link = became(w, name);
  const details = [
    w.from_month && !w.got_at && { label: S.details.from, value: monthYear(`${w.from_month}-01`) },
    (sid || w.species_text) && {
      label: S.details.species,
      value: sid ? (
        common(sid)
      ) : (
        <>
          {w.species_text} <span className="muted">{S.notInSpecies}</span>
        </>
      ),
    },
    // A long source reads better under its label, as notes always do.
    w.source && { label: S.details.source, value: w.source, block: w.source.length > LONG },
    w.notes && { label: S.details.notes, value: w.notes, block: true },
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
    <button ref={removeRef} type="button" className="button-outline wish-action danger-text" onClick={() => ask(true)}>
      {S.remove}
    </button>
  );

  return (
    <Sheet
      open
      title={name}
      sub={sub}
      // The title already names it: the icon is decoration here.
      lead={
        <span aria-hidden="true">
          <PlantIcon icon={sid ? iconOf(sid) : "seedling"} label={name} />
        </span>
      }
      onClose={onClose}
    >
      <div className="stack-tight">
        {w.got_at && (
          <p className="wish-got">
            {S.gotLine(gotDay(w.got_at))}
            {link && (
              <>
                {" · "}
                <Link to={link.to}>{link.text}</Link>
              </>
            )}
          </p>
        )}
        {details.length > 0 && (
          <dl className="wish-details">
            {details.map((x) => (
              <div key={x.label} className={"block" in x && x.block ? "wish-kv wish-kv-block" : "wish-kv"}>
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
              ref={confirmRef}
              type="button"
              className="button-danger"
              disabled={!online || del.isPending}
              onClick={() => del.mutate(undefined, { onSuccess: onClose })}
            >
              {S.removeConfirm}
            </button>
            <button ref={cancelRef} type="button" className="button-soft" onClick={() => ask(false)}>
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
