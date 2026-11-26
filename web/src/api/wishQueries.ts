import type { WishInput, WishPatch, WishView } from "@rhizel/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "./client";

export const useWishes = (q: { include_got?: boolean } = {}, enabled = true) =>
  useQuery({
    queryKey: ["wishes", "list", !!q.include_got] as const,
    queryFn: () => apiFetch<WishView[]>(`/api/wishes${q.include_got ? "?include_got=true" : ""}`),
    enabled,
  });

export const useWish = (id: string | null) =>
  useQuery({
    queryKey: ["wishes", "one", id] as const,
    queryFn: () => apiFetch<WishView>(`/api/wishes/${id}`),
    enabled: !!id,
  });

/** Every wish change refetches the lists. */
function useChange<I, O>(fn: (input: I) => Promise<O>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSettled: () => void qc.invalidateQueries({ queryKey: ["wishes"] }),
  });
}

export const useCreateWish = () =>
  useChange((w: WishInput) => apiFetch<WishView>("/api/wishes", { method: "POST", json: w }));
export const usePatchWish = (id: string) =>
  useChange((w: WishPatch) => apiFetch<WishView>(`/api/wishes/${id}`, { method: "PATCH", json: w }));
export const useDeleteWish = (id: string) =>
  useChange(() => apiFetch<{ deleted: true }>(`/api/wishes/${id}`, { method: "DELETE" }));
export const useWishBack = (id: string) =>
  useChange(() => apiFetch<WishView>(`/api/wishes/${id}/back`, { method: "POST" }));
