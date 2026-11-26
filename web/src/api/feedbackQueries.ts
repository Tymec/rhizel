import type { Feedback, FeedbackCategory, FeedbackContext, FeedbackStatus } from "@rhizel/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch, qs } from "./client";

const KEY = ["feedback"];

export type FeedbackDraft = { category: FeedbackCategory; note: string; context: FeedbackContext; image: Blob | null };

/** Saves one item: a multipart POST with the `data` JSON and the marked-up PNG when there is one. */
export function useSendFeedback() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ image, ...data }: FeedbackDraft) => {
      const body = new FormData();
      body.set("data", JSON.stringify(data));
      if (image) body.set("image", image, "feedback.png");
      return apiFetch<Feedback>("/api/feedback", { method: "POST", body });
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: KEY }),
  });
}

export const useFeedbackList = (status?: FeedbackStatus) =>
  useQuery({
    queryKey: [...KEY, "list", status ?? "all"],
    queryFn: () => apiFetch<Feedback[]>(`/api/feedback${qs({ status })}`),
  });

export const useFeedback = (id: string, enabled = true) =>
  useQuery({ enabled, queryKey: [...KEY, "item", id], queryFn: () => apiFetch<Feedback>(`/api/feedback/${id}`) });

export type FeedbackPatch = { id: string } & ({ status: "fixed"; fixed_note: string } | { status: "open" });

export function usePatchFeedback() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...json }: FeedbackPatch) =>
      apiFetch<Feedback>(`/api/feedback/${id}`, { method: "PATCH", json }),
    onSuccess: () => qc.invalidateQueries({ queryKey: KEY }),
  });
}

export function useDeleteFeedback() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiFetch<void>(`/api/feedback/${id}`, { method: "DELETE" }),
    // Not the deleted item itself: refetching it would 404 while its page is still on screen.
    onSuccess: (_, id) =>
      qc.invalidateQueries({
        queryKey: KEY,
        predicate: (q) => !(q.queryKey[1] === "item" && q.queryKey[2] === id),
      }),
  });
}
