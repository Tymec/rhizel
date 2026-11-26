import { fromLabel, todayIn, type WishView, wishName } from "@rhizel/shared";
import { useSettings } from "../api/careQueries";
import { type SpeciesView, useSpeciesIcons, useSpeciesList } from "../api/queries";
import { normalize } from "../search";
import { strings } from "../strings";
import { useToday } from "./care/careWords";
import { Badge, Row } from "./kit";
import { PlantIcon } from "./PlantIcon";

// The wish row and the helpers the wish form, sheet and the packet and plant forms share.

const S = strings.wishes;
const MONTHS_SHORT = strings.dates.monthsShort;

/** The species a written name means: its common name, ignoring case and accents ("Jalapeno" is "Jalapeño"). */
export function speciesByName(
  list: SpeciesView[] | undefined,
  text: string | null | undefined,
): SpeciesView | undefined {
  const t = text?.trim();
  if (!t) return undefined;
  const n = normalize(t);
  return list?.find((s) => normalize(s.names.common) === n);
}

/** The wish's species: its own, else the one its written name matches (a species added after the wish). */
export const wishSpeciesId = (w: WishView, list: SpeciesView[] | undefined): string | null =>
  w.species_id ?? speciesByName(list, w.species_text)?.id ?? null;

/** A species id's common name from the list (the id itself while the list loads). */
export const commonOf =
  (list: SpeciesView[] | undefined) =>
  (id: string): string =>
    list?.find((s) => s.id === id)?.names.common ?? id;

/** Only http(s) links show as links (the server refuses anything else). */
export const linkOk = (s: string) => s.trim() === "" || /^https?:\/\/\S+$/i.test(s.trim());

/** "24 Nov" for the day a wish was got, in the Settings timezone. */
export function useGotDay(): (gotAt: string) => string {
  const tz = useSettings().data?.timezone;
  return (gotAt) => {
    const d = todayIn(tz, new Date(gotAt));
    return `${Number(d.slice(8, 10))} ${MONTHS_SHORT[Number(d.slice(5, 7)) - 1]}`;
  };
}

/** The species (or the text the grower wrote), shown only under a cultivar. */
export function speciesPart(w: WishView, common: (id: string) => string, sid: string | null): string | null {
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
      chevron
    />
  );
}
