import type { AreaView, GuideListItem, Location, PlantView, SystemView, VesselView } from "@rhizel/shared";
import { areaHref } from "./areas";
import { coversLabel } from "./components/guides/words";
import { strings } from "./strings";

/** `also` is the other name a result was found by; only set when no name the grower sees matched. */
export type Hit = { id: string; title: string; sub: string; to: string; also?: string };
type Data = {
  plants: PlantView[];
  locations: Location[];
  areas?: AreaView[];
  systems: SystemView[];
  vessels: VesselView[];
  guides?: GuideListItem[];
  speciesName: (id: string) => string;
};

const MAX = 8;

/** Lower case without accents: "Jalapeño" → "jalapeno". */
export const normalize = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** Whether any of the fields has the already normalized `needle` in it. */
export const hasText = (needle: string, ...fields: (string | null | undefined)[]) =>
  fields.some((f) => f && normalize(f).includes(needle));

/** The first other name that matches `needle`, only when none of the names the grower sees does (the `also` of a Hit). */
export function otherName(
  needle: string,
  aliases: string[] | undefined,
  ...visible: (string | null | undefined)[]
): string | undefined {
  return hasText(needle, ...visible) ? undefined : aliases?.find((a) => hasText(needle, a));
}

/** Search the lists already loaded (UI design §11.8): plants by name, species or cultivar (living first), then rooms, systems and vessels. */
/** App pages search can open by name (Activity has no tab of its own). */
const PAGES: (Hit & { words: string[] })[] = [
  {
    id: "activity",
    title: strings.activity.title,
    sub: strings.activity.sub,
    to: "/activity",
    words: ["activity", "history", "log", "audit"],
  },
  {
    id: "gallery",
    title: strings.gallery.title,
    sub: strings.gallery.navSub,
    to: "/gallery",
    words: ["gallery", "photos", "pictures"],
  },
  {
    id: "guides",
    title: strings.guides.title,
    sub: strings.guides.navSub,
    to: "/guides",
    words: ["guides", "advice"],
  },
];

export function searchAll(
  q: string,
  data: Data,
  max = MAX,
): { plants: Hit[]; places: Hit[]; guides: Hit[]; pages: Hit[] } {
  const needle = normalize(q.trim());
  if (!needle) return { plants: [], places: [], guides: [], pages: [] };
  const pages = PAGES.filter((p) => p.words.some((w) => w.startsWith(needle))).map(({ words: _w, ...h }) => h);
  const has = (...fields: (string | null | undefined)[]) => hasText(needle, ...fields);
  const alias = (aliases: string[] | undefined, ...visible: (string | null | undefined)[]) =>
    otherName(needle, aliases, ...visible);
  const found = (aliases: string[] | undefined, ...visible: (string | null | undefined)[]) =>
    has(...visible) || alias(aliases, ...visible) !== undefined;
  const withAlso = (also: string | undefined) => (also === undefined ? {} : { also });
  const rooms = new Map(data.locations.map((l) => [l.id, l.name]));

  const plants = data.plants
    .filter((p) => found(p.aliases, p.name, p.species.common, data.speciesName(p.species.id), p.cultivar))
    .sort((a, b) => Number(b.status === "alive") - Number(a.status === "alive") || a.name.localeCompare(b.name))
    .slice(0, max)
    .map((p) => {
      const where = !p.placement
        ? strings.plants.notPlaced
        : p.placement.type === "vessel"
          ? p.placement.vessel_name
          : p.placement.system_name;
      return {
        id: p.id,
        title: p.name,
        sub: `${data.speciesName(p.species.id)} · ${where}`,
        to: `/plants/${p.id}`,
        ...withAlso(alias(p.aliases, p.name, p.species.common, data.speciesName(p.species.id), p.cultivar)),
      };
    });

  const places: Hit[] = [
    ...data.locations
      .filter((l) => found(l.aliases, l.name))
      .map((l) => ({
        id: l.id,
        title: l.name,
        sub: strings.search.room,
        to: `/places/${l.id}`,
        ...withAlso(alias(l.aliases, l.name)),
      })),
    ...(data.areas ?? [])
      .filter((a) => found(a.aliases, a.name))
      .map((a) => ({
        id: a.id,
        title: a.name,
        sub: `${strings.search.area} · ${rooms.get(a.location_id) ?? ""}`,
        to: areaHref(a.location_id, a.id),
        ...withAlso(alias(a.aliases, a.name)),
      })),
    ...data.systems
      .filter((s) => s.status !== "retired" && found(s.aliases, s.name))
      .map((s) => ({
        id: s.id,
        title: s.name,
        sub: rooms.get(s.location_id) ?? "",
        to: `/systems/${s.id}`,
        ...withAlso(alias(s.aliases, s.name)),
      })),
    ...data.vessels
      .filter((v) => v.status === "active" && found(v.aliases, v.name))
      .map((v) => ({
        id: v.id,
        title: v.name,
        sub: rooms.get(v.location_id) ?? "",
        to: `/vessels/${v.id}`,
        ...withAlso(alias(v.aliases, v.name)),
      })),
  ].slice(0, max);

  // By title here; the Guides list also looks inside the text.
  const guides = (data.guides ?? [])
    .filter((g) => has(g.title))
    .slice(0, max)
    .map((g) => ({ id: g.id, title: g.title, sub: coversLabel(g.covers), to: `/guides/${g.id}` }));

  return { plants, places, guides, pages };
}
