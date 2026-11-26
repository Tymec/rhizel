import type {
  DoseSuggestion,
  EquipmentInput,
  EquipmentPatch,
  EquipmentQuery,
  EquipmentView,
  ProductContainerInput,
  ProductDetail,
  ProductInput,
  ProductPatch,
  ProductView,
  UseSetInput,
  UseTarget,
  UseView,
} from "@rhizel/shared";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { invalidateCare } from "./careQueries";
import { apiFetch } from "./client";

type CareScope = { type: "system" | "vessel" | "plant"; id: string };
type UseTargetRef = { type: UseTarget; id: string };
type EquipmentFilter = Omit<EquipmentQuery, "include_retired"> & { include_retired?: boolean };

const gk = {
  products: (archived: boolean) => ["products", "list", archived] as const,
  product: (id: string) => ["products", "one", id] as const,
  equipment: (q: EquipmentFilter) => ["equipment", "list", q] as const,
  uses: (t: UseTargetRef) => ["uses", t.type, t.id] as const,
  dose: (s: CareScope, litres: number | undefined) => ["dose", s.type, s.id, litres ?? null] as const,
};

const qs = (q: Record<string, string | number | boolean | undefined>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) if (v !== undefined) p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : "";
};

export const useProducts = (q: { include_archived?: boolean } = {}) =>
  useQuery({
    queryKey: gk.products(!!q.include_archived),
    queryFn: () => apiFetch<ProductView[]>(`/api/products${q.include_archived ? "?include_archived=true" : ""}`),
  });
export const useProduct = (id: string) =>
  useQuery({
    queryKey: gk.product(id),
    queryFn: () => apiFetch<ProductDetail>(`/api/products/${id}`),
    enabled: id !== "",
  });

/** A product change can change what the logs show, and the other way round: uses and the timelines refetch too. */
function useChangeProducts<I, O>(fn: (input: I) => Promise<O>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["products"] });
      void qc.invalidateQueries({ queryKey: ["uses"] });
      // Doses and archive state feed the prefill.
      void qc.invalidateQueries({ queryKey: ["dose"] });
    },
  });
}

export const useCreateProduct = () =>
  useChangeProducts((p: ProductInput) => apiFetch<ProductView>("/api/products", { method: "POST", json: p }));
export const usePatchProduct = (id: string) =>
  useChangeProducts((p: ProductPatch) => apiFetch<ProductView>(`/api/products/${id}`, { method: "PATCH", json: p }));
export const useOpenContainer = (id: string) =>
  useChangeProducts((c: ProductContainerInput) =>
    apiFetch<ProductView>(`/api/products/${id}/containers`, { method: "POST", json: c }),
  );
export const useArchiveProduct = (id: string) =>
  useChangeProducts(() => apiFetch<ProductView>(`/api/products/${id}/archive`, { method: "POST" }));
export const useRestoreProduct = (id: string) =>
  useChangeProducts(() => apiFetch<ProductView>(`/api/products/${id}/restore`, { method: "POST" }));
export const useDeleteProduct = (id: string) =>
  useChangeProducts(() => apiFetch<{ deleted: true }>(`/api/products/${id}`, { method: "DELETE" }));

export const useEquipment = (q: EquipmentFilter = {}) =>
  useQuery({
    queryKey: gk.equipment(q),
    queryFn: () => apiFetch<EquipmentView[]>(`/api/equipment${qs(q)}`),
  });

function useChangeEquipment<I, O>(fn: (input: I) => Promise<O>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["equipment"] });
    },
  });
}

export const useCreateEquipment = () =>
  useChangeEquipment((e: EquipmentInput) => apiFetch<EquipmentView>("/api/equipment", { method: "POST", json: e }));
export const usePatchEquipment = (id: string) =>
  useChangeEquipment((e: EquipmentPatch) =>
    apiFetch<EquipmentView>(`/api/equipment/${id}`, { method: "PATCH", json: e }),
  );
export const useRetireEquipment = (id: string) =>
  useChangeEquipment(() => apiFetch<EquipmentView>(`/api/equipment/${id}/retire`, { method: "POST" }));
export const useRestoreEquipment = (id: string) =>
  useChangeEquipment(() => apiFetch<EquipmentView>(`/api/equipment/${id}/restore`, { method: "POST" }));
export const useDeleteEquipment = (id: string) =>
  useChangeEquipment(() => apiFetch<{ deleted: true }>(`/api/equipment/${id}`, { method: "DELETE" }));

export const useUses = (target: UseTargetRef, enabled = true) =>
  useQuery({
    queryKey: gk.uses(target),
    queryFn: () => apiFetch<UseView[]>(`/api/uses${qs({ target_type: target.type, target_id: target.id })}`),
    enabled,
  });

/** Replace the products used on one care or treatment log. Changes % left and the history lines. */
export function useSetLogUses() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: UseSetInput) => apiFetch<UseView[]>("/api/uses", { method: "PUT", json: input }),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["products"] });
      void qc.invalidateQueries({ queryKey: ["uses"] });
      void qc.invalidateQueries({ queryKey: ["timeline"] });
      invalidateCare(qc, { tasks: false });
    },
  });
}

/** The dose prefill for a care scope; `litres` overrides the reservoir's volume. */
export const useDose = (scope: CareScope, litres: number | undefined, enabled = true) =>
  useQuery({
    queryKey: gk.dose(scope, litres),
    queryFn: () => apiFetch<DoseSuggestion>(`/api/dose${qs({ scope_type: scope.type, scope_id: scope.id, litres })}`),
    enabled,
    // Stepping the litres refetches; the rows keep the last amounts meanwhile instead of blinking empty.
    placeholderData: keepPreviousData,
  });
