import type { AboutView } from "@rhizel/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "./client";

const KEY = ["about"];
export const useAbout = () => useQuery({ queryKey: KEY, queryFn: () => apiFetch<AboutView>("/api/about") });

/** The grower closed "What's new": remember the running version as seen. */
export function useMarkSeen() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => apiFetch<void>("/api/about/seen", { method: "POST" }),
    onMutate: () => qc.setQueryData<AboutView>(KEY, (a) => (a ? { ...a, seen_version: a.version } : a)),
  });
}
