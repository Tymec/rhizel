import type {
  BatchCount,
  BatchView,
  GraduateInput,
  SeedBatchInput,
  VesselInput,
  VesselPatch,
  VesselView,
} from "@hydrocore/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "./client";
import { invalidatePlaces } from "./queries";

const bk = {
  list: (q: { vessel_id?: string; status?: string }) => ["batches", "list", q] as const,
  one: (id: string) => ["batches", "one", id] as const,
};
const qs = (q: Record<string, string | undefined>) => {
  const p = new URLSearchParams(Object.entries(q).filter((e): e is [string, string] => e[1] !== undefined)).toString();
  return p ? `?${p}` : "";
};

export const useVessel = (id: string) =>
  useQuery({
    queryKey: ["vessels", "one", id],
    queryFn: () => apiFetch<VesselView>(`/api/vessels/${id}`),
    enabled: id !== "",
  });
export const useBatches = (q: { vessel_id?: string; status?: "active" | "done" } = {}) =>
  useQuery({ queryKey: bk.list(q), queryFn: () => apiFetch<BatchView[]>(`/api/seed-batches${qs(q)}`) });
export const useBatch = (id: string) =>
  useQuery({ queryKey: bk.one(id), queryFn: () => apiFetch<BatchView>(`/api/seed-batches/${id}`) });

function useChange<I, O>(fn: (input: I) => Promise<O>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["batches"] });
      invalidatePlaces(qc);
    },
  });
}

export const useCreateVessel = () =>
  useChange((v: VesselInput) => apiFetch<VesselView>("/api/vessels", { method: "POST", json: v }));
export const usePatchVessel = (id: string) =>
  useChange((v: VesselPatch) => apiFetch<VesselView>(`/api/vessels/${id}`, { method: "PATCH", json: v }));
export const useCreateBatch = () =>
  useChange((b: SeedBatchInput) => apiFetch<BatchView>("/api/seed-batches", { method: "POST", json: b }));
export const useLogCount = (id: string) =>
  useChange((c: BatchCount) => apiFetch<BatchView>(`/api/seed-batches/${id}/counts`, { method: "POST", json: c }));
export const useGraduate = (id: string) =>
  useChange((g: GraduateInput) => apiFetch<unknown>(`/api/seed-batches/${id}/graduate`, { method: "POST", json: g }));
export const useSetBatchStatus = (id: string) =>
  useChange((status: "active" | "done") =>
    apiFetch<BatchView>(`/api/seed-batches/${id}`, { method: "PATCH", json: { status } }),
  );
