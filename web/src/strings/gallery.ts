import { count } from "./count";

export const gallery = {
  photos: {
    title: "Photos",
    add: "Photo",
    addPhoto: "Add photo",
    empty: "No photos yet",
    seeAll: (n: number) => `See all ${n}`,
    from: (name: string) => `From ${name}`,
    open: (name: string) => `Open ${name}`,
    /** A tile's accessible name when it has no caption. */
    tile: (when: string) => `Photo, ${when}`,
  },
  gallery: {
    title: "Gallery",
    navSub: "Every photo in one place",
    count: (n: number) => (n === 0 ? "No photos" : count(n, "photo")),
    allPhotos: "All photos",
    showAll: "Show all photos",
    clear: "Show all photos",
    pickTitle: "Show photos of",
    kinds: { all: "All", plant: "Plants", batch: "Batches", system: "Systems", vessel: "Vessels" },
    kindOne: { plant: "Plant", batch: "Seed batch", system: "System", vessel: "Vessel" },
    kindAll: { plant: "All plants", batch: "All seed batches", system: "All systems", vessel: "All vessels" },
    kindChip: { plant: "Plants", batch: "Seed batches", system: "Systems", vessel: "Vessels" },
    allHint: "Every photo of your plants, seed batches, systems and vessels. Pick a kind to narrow it down.",
    listHint: "Only things that have photos are listed, newest photo first.",
    search: "Search",
    ownerSub: (status: string | null, when: string) =>
      status ? `${status} · last photo ${when}` : `Last photo ${when}`,
    status: { plant: "Ended", batch: "Done", system: "Retired", vessel: "Archived" },
    noneOf: (name: string) => `No photos of ${name} yet`,
    noneOfKind: {
      plant: "No plant photos yet",
      batch: "No seed batch photos yet",
      system: "No system photos yet",
      vessel: "No vessel photos yet",
    },
    noneAtAll: "No photos yet. Add one from a plant, a seed batch, a system or a vessel.",
    showOlder: "Show older",
    month: (label: string, n: number) => `${label} · ${n}`,
    /** "2026-12" as "December 2026". */
    monthLabel: (ym: string) => {
      const [y, m] = ym.split("-").map(Number) as [number, number];
      return new Date(Date.UTC(y, m - 1, 15)).toLocaleDateString("en-GB", {
        month: "long",
        year: "numeric",
        timeZone: "UTC",
      });
    },
  },
} as const;
