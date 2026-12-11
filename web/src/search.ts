import type { Location, PlantView, SystemView, VesselView } from "@rhizel/shared";
import { strings } from "./strings";

export type Hit = { id: string; title: string; sub: string; to: string };
type Data = {
  plants: PlantView[];
  locations: Location[];
  systems: SystemView[];
  vessels: VesselView[];
  speciesName: (id: string) => string;
};

const MAX = 8;

/** Lower case without accents: "Jalapeño" → "jalapeno". */
export const normalize = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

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
];

export function searchAll(q: string, data: Data): { plants: Hit[]; places: Hit[]; pages: Hit[] } {
  const needle = normalize(q.trim());
  if (!needle) return { plants: [], places: [], pages: [] };
  const pages = PAGES.filter((p) => p.words.some((w) => w.startsWith(needle))).map(({ words: _w, ...h }) => h);
  const has = (...fields: (string | null | undefined)[]) => fields.some((f) => f && normalize(f).includes(needle));
  const rooms = new Map(data.locations.map((l) => [l.id, l.name]));

  const plants = data.plants
    .filter((p) => has(p.name, p.species.common, data.speciesName(p.species.id), p.cultivar))
    .sort((a, b) => Number(b.status === "alive") - Number(a.status === "alive") || a.name.localeCompare(b.name))
    .slice(0, MAX)
    .map((p) => {
      const where = !p.placement
        ? strings.plants.notPlaced
        : p.placement.type === "vessel"
          ? p.placement.vessel_name
          : p.placement.system_name;
      return { id: p.id, title: p.name, sub: `${data.speciesName(p.species.id)} · ${where}`, to: `/plants/${p.id}` };
    });

  const places: Hit[] = [
    ...data.locations
      .filter((l) => has(l.name))
      .map((l) => ({ id: l.id, title: l.name, sub: strings.search.room, to: `/places/${l.id}` })),
    ...data.systems
      .filter((s) => s.status !== "retired" && has(s.name))
      .map((s) => ({ id: s.id, title: s.name, sub: rooms.get(s.location_id) ?? "", to: `/systems/${s.id}` })),
    ...data.vessels
      .filter((v) => v.status === "active" && has(v.name))
      .map((v) => ({ id: v.id, title: v.name, sub: rooms.get(v.location_id) ?? "", to: `/vessels/${v.id}` })),
  ].slice(0, MAX);

  return { plants, places, pages };
}
