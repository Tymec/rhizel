import type { WelcomeView } from "@rhizel/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "./client";

const KEY = ["welcome"];

/** Today's welcome guide. A failed load means no card: it never blocks Today. */
export const useWelcome = (enabled = true) =>
  useQuery({ queryKey: KEY, queryFn: () => apiFetch<WelcomeView>("/api/welcome"), enabled, retry: false });

/** "Hide this guide": gone for good. */
export function useHideWelcome() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => apiFetch<void>("/api/welcome/hide", { method: "POST" }),
    onMutate: () => qc.setQueryData<WelcomeView>(KEY, (w) => (w ? { ...w, show: false } : w)),
    onSettled: () => qc.invalidateQueries({ queryKey: KEY }),
  });
}
