import type { KeyCreatedView, KeyView } from "@rhizel/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "./client";
import { useSingleFlight } from "./singleFlight";

const KEY = ["keys"];
export const useKeys = () => useQuery({ queryKey: KEY, queryFn: () => apiFetch<KeyView[]>("/api/keys") });

export function useCreateKey() {
  const qc = useQueryClient();
  return useSingleFlight(
    useMutation({
      mutationFn: (name: string) => apiFetch<KeyCreatedView>("/api/keys", { method: "POST", json: { name } }),
      onSettled: () => qc.invalidateQueries({ queryKey: KEY }),
    }),
  );
}

export function useRevokeKey() {
  const qc = useQueryClient();
  return useSingleFlight(
    useMutation({
      mutationFn: (id: string) => apiFetch<KeyView>(`/api/keys/${id}/revoke`, { method: "POST" }),
      onSettled: () => qc.invalidateQueries({ queryKey: KEY }),
    }),
  );
}
