import type {
  BatchCount,
  BatchView,
  GraduateInput,
  Photo,
  SeedBatchInput,
  SeedBatchPatch,
  VesselInput,
  VesselPatch,
  VesselView,
} from "@rhizel/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch, qs } from "./client";
import { invalidatePlaces, invalidateUses } from "./queries";

const bk = {
  list: (q: { vessel_id?: string; status?: string }) => ["batches", "list", q] as const,
  one: (id: string) => ["batches", "one", id] as const,
};

export const useVessel = (id: string, enabled = true) =>
  useQuery({
    queryKey: ["vessels", "one", id],
    queryFn: () => apiFetch<VesselView>(`/api/vessels/${id}`),
    enabled: enabled && id !== "",
  });
export const useBatches = (q: { vessel_id?: string; status?: "active" | "done" } = {}) =>
  useQuery({ queryKey: bk.list(q), queryFn: () => apiFetch<BatchView[]>(`/api/seed-batches${qs(q)}`) });
export const useBatch = (id: string) =>
  useQuery({
    queryKey: bk.one(id),
    queryFn: () => apiFetch<BatchView>(`/api/seed-batches/${id}`),
    enabled: id !== "",
  });

/** A seed batch's own photos, newest first (under batches: kept offline, refreshed by every batch change). */
export const useBatchPhotos = (id: string) =>
  useQuery({
    queryKey: [...bk.one(id), "photos"],
    queryFn: () => apiFetch<Photo[]>(`/api/photos${qs({ owner_type: "batch", owner_id: id })}`),
    enabled: id !== "",
  });

function useChange<I, O>(fn: (input: I) => Promise<O>, { uses = false } = {}) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["batches"] });
      // Sowing and sown-count edits change their packet's count.
      void qc.invalidateQueries({ queryKey: ["packets"] });
      // A count can open "Take off heat"; graduating or closing a batch can close it.
      void qc.invalidateQueries({ queryKey: ["tasks"] });
      invalidatePlaces(qc);
      if (uses) invalidateUses(qc);
    },
  });
}

export const useCreateVessel = () =>
  useChange((v: VesselInput) => apiFetch<VesselView>("/api/vessels", { method: "POST", json: v }));
export const usePatchVessel = (id: string) =>
  useChange((v: VesselPatch) => apiFetch<VesselView>(`/api/vessels/${id}`, { method: "PATCH", json: v }));
/** A sowing can carry the medium it used. */
export const useCreateBatch = () =>
  useChange((b: SeedBatchInput) => apiFetch<BatchView>("/api/seed-batches", { method: "POST", json: b }), {
    uses: true,
  });
export const useLogCount = (id: string) =>
  useChange((c: BatchCount) => apiFetch<BatchView>(`/api/seed-batches/${id}/counts`, { method: "POST", json: c }));
export const useGraduate = (id: string) =>
  useChange((g: GraduateInput) => apiFetch<unknown>(`/api/seed-batches/${id}/graduate`, { method: "POST", json: g }));
export const usePatchBatch = (id: string) =>
  useChange((p: SeedBatchPatch) => apiFetch<BatchView>(`/api/seed-batches/${id}`, { method: "PATCH", json: p }));
export const useSetBatchStatus = (id: string) =>
  useChange((status: "active" | "done") =>
    apiFetch<BatchView>(`/api/seed-batches/${id}`, { method: "PATCH", json: { status } }),
  );
