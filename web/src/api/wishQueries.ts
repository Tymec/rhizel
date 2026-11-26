import type { WishInput, WishPatch, WishView } from "@rhizel/shared";
import { type QueryClient, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "./client";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A wish id from a URL: only a UUID (anything else is ignored, never put in a path). */
export const wishIdFrom = (raw: string | null): string | null => (raw && UUID.test(raw) ? raw : null);

const path = (id: string) => `/api/wishes/${encodeURIComponent(id)}`;
const LISTS = [
  ["wishes", "list", true],
  ["wishes", "list", false],
] as const;

export const useWishes = (q: { include_got?: boolean } = {}, enabled = true) =>
  useQuery({
    queryKey: ["wishes", "list", !!q.include_got] as const,
    queryFn: () => apiFetch<WishView[]>(`/api/wishes${q.include_got ? "?include_got=true" : ""}`),
    enabled,
  });

/** One wish; starts from a cached list's copy (offline, or before the fetch answers), then refetches. */
export function useWish(id: string | null) {
  const qc = useQueryClient();
  const cached = () => {
    for (const key of LISTS) {
      const w = qc.getQueryData<WishView[]>(key)?.find((x) => x.id === id);
      if (w) return { w, at: qc.getQueryState(key)?.dataUpdatedAt };
    }
    return undefined;
  };
  return useQuery({
    queryKey: ["wishes", "one", id] as const,
    queryFn: () => apiFetch<WishView>(path(id!)),
    enabled: !!id,
    initialData: () => cached()?.w,
    initialDataUpdatedAt: () => cached()?.at,
  });
}

/** The saved wish into every cached copy, so nothing shows the old values while the lists refetch. */
function putWish(qc: QueryClient, w: WishView) {
  qc.setQueryData<WishView>(["wishes", "one", w.id], w);
  for (const key of LISTS) qc.setQueryData<WishView[]>(key, (list) => list?.map((x) => (x.id === w.id ? w : x)));
}

/** Every wish change refetches the lists; a change that answers with the wish puts it in the caches first. */
function useChange<I, O>(fn: (input: I) => Promise<O>, put = false) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (out) => {
      if (put) putWish(qc, out as WishView);
    },
    onSettled: () => void qc.invalidateQueries({ queryKey: ["wishes"] }),
  });
}

export const useCreateWish = () =>
  useChange((w: WishInput) => apiFetch<WishView>("/api/wishes", { method: "POST", json: w }));
export const usePatchWish = (id: string) =>
  useChange((w: WishPatch) => apiFetch<WishView>(path(id), { method: "PATCH", json: w }), true);
export const useDeleteWish = (id: string) =>
  useChange(() => apiFetch<{ deleted: true }>(path(id), { method: "DELETE" }));
export const useWishBack = (id: string) =>
  useChange(() => apiFetch<WishView>(`${path(id)}/back`, { method: "POST" }), true);
