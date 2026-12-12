import type { WelcomeView } from "@rhizel/shared";
import { type QueryClient, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "./client";

const KEY = ["welcome"];

/** Today's welcome guide. A failed load means no card: it never blocks Today. */
export const useWelcome = (enabled = true) =>
  useQuery({ queryKey: KEY, queryFn: () => apiFetch<WelcomeView>("/api/welcome"), enabled, retry: false });

/** Shows or hides the card at once; what it was before comes back if the save fails. */
function flip(qc: QueryClient, show: boolean) {
  const previous = qc.getQueryData<WelcomeView>(KEY);
  qc.setQueryData<WelcomeView>(KEY, (w) => (w ? { ...w, show } : w));
  return previous;
}

/** Settings › About: bring a hidden guide back. */
export function useShowWelcome() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => apiFetch<void>("/api/welcome/show", { method: "POST" }),
    onMutate: () => flip(qc, true),
    onError: (_err, _v, previous) => qc.setQueryData(KEY, previous),
    onSettled: () => qc.invalidateQueries({ queryKey: KEY }),
  });
}

/** "Hide this guide": it can come back from Settings › About. */
export function useHideWelcome() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => apiFetch<void>("/api/welcome/hide", { method: "POST" }),
    onMutate: () => flip(qc, false),
    onError: (_err, _v, previous) => qc.setQueryData(KEY, previous),
    onSettled: () => qc.invalidateQueries({ queryKey: KEY }),
  });
}
