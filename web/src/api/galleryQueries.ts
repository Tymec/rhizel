import { GALLERY_KINDS, type GalleryKind, type GalleryOwners, type GalleryPage } from "@rhizel/shared";
import { keepPreviousData, useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { apiFetch, qs } from "./client";

/** At most one: all of a kind, or one thing. */
export type GalleryFilter = { kind?: GalleryKind; plant?: string; batch?: string; system?: string; vessel?: string };

const THINGS = ["plant", "batch", "system", "vessel"] as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The photos, newest first, a page at a time ("Show older"). A new filter keeps the old photos until its own arrive. */
export const useGallery = (f: GalleryFilter) =>
  useInfiniteQuery({
    queryKey: ["gallery", f],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => apiFetch<GalleryPage>(`/api/gallery${qs({ ...f, before: pageParam, limit: 60 })}`),
    getNextPageParam: (last) => last.next ?? undefined,
    placeholderData: keepPreviousData,
  });

/** Every thing that has photos, for the picker. */
export const useGalleryOwners = (enabled: boolean) =>
  useQuery({
    queryKey: ["gallery", "owners"],
    queryFn: () => apiFetch<GalleryOwners>("/api/gallery/owners"),
    enabled,
  });

/** The first thing in the address (plant, batch, system, vessel) wins, then a kind, else no filter. */
export function filterFromParams(params: URLSearchParams): GalleryFilter {
  for (const t of THINGS) {
    const v = params.get(t);
    if (v && UUID.test(v)) return { [t]: v };
  }
  const kind = params.get("kind");
  return (GALLERY_KINDS as readonly string[]).includes(kind ?? "") ? { kind: kind as GalleryKind } : {};
}

/** The address search for a filter: "batch=<id>", "kind=plant", or "". */
export function filterToSearch(f: GalleryFilter): string {
  for (const t of THINGS) if (f[t]) return `${t}=${f[t]}`;
  return f.kind ? `kind=${f.kind}` : "";
}
