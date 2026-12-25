import type { GuideListItem, GuideTarget, GuideView } from "@rhizel/shared";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch, qs } from "./client";

export const guideKey = (id: string) => ["guides", "one", id] as const;

export const useGuides = (q = "", enabled = true) =>
  useQuery({
    queryKey: ["guides", "list", q],
    queryFn: () => apiFetch<GuideListItem[]>(`/api/guides${qs({ q })}`),
    placeholderData: keepPreviousData,
    enabled,
  });

/** The guides that reach one thing, its own first. */
export const useGuidesFor = (type: GuideTarget, id: string) =>
  useQuery({
    queryKey: ["guides", "for", type, id],
    queryFn: () => apiFetch<GuideListItem[]>(`/api/guides${qs({ for_type: type, for_id: id })}`),
  });

export const useGuide = (id: string, always = false) =>
  useQuery({
    queryKey: guideKey(id),
    queryFn: () => apiFetch<GuideView>(`/api/guides/${id}`),
    enabled: id !== "",
    ...(always && { refetchOnMount: "always" as const }),
  });

export function useDeleteGuide(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => apiFetch<{ deleted: true }>(`/api/guides/${id}`, { method: "DELETE" }),
    onSuccess: () => {
      qc.removeQueries({ queryKey: guideKey(id) });
      void qc.invalidateQueries({ queryKey: ["guides"] });
    },
  });
}
