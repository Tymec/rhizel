import type {
  AffectsEntry,
  CareKind,
  ContainerPriceInput,
  DoseSuggestion,
  EquipmentInput,
  EquipmentPatch,
  EquipmentQuery,
  EquipmentView,
  Photo,
  ProductContainerInput,
  ProductDetail,
  ProductInput,
  ProductPatch,
  ProductView,
  UseSetInput,
  UseTarget,
  UseView,
} from "@rhizel/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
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
  affects: (type: string, id: string) => ["affects", type, id] as const,
  dose: (s: CareScope, kind?: CareKind) => ["dose", s.type, s.id, kind ?? null] as const,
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

/**
 * A product change can change what the logs show, and the other way round: uses and the timelines refetch too. A
 * container's price (or a new one's) moves the money, the purchases and what is left to open.
 */
function useChangeProducts<I, O>(fn: (input: I) => Promise<O>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSettled: () => {
      for (const k of ["products", "uses", "dose", "costs", "purchases", "prices", "plants", "systems", "vessels"])
        void qc.invalidateQueries({ queryKey: [k] });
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
/** Sets or changes one container's price: a purchase line, a typed price, or null for none. */
export const useSetContainerPrice = (id: string, containerId: string) =>
  useChangeProducts((c: ContainerPriceInput) =>
    apiFetch<ProductView>(`/api/products/${id}/containers/${containerId}`, { method: "PATCH", json: c }),
  );
export const useArchiveProduct = (id: string) =>
  useChangeProducts(() => apiFetch<ProductView>(`/api/products/${id}/archive`, { method: "POST" }));
export const useRestoreProduct = (id: string) =>
  useChangeProducts(() => apiFetch<ProductView>(`/api/products/${id}/restore`, { method: "POST" }));
export const useDeleteProduct = (id: string) =>
  useChangeProducts(() => apiFetch<{ deleted: true }>(`/api/products/${id}`, { method: "DELETE" }));

export const useEquipment = (q: EquipmentFilter = {}, enabled = true) =>
  useQuery({
    queryKey: gk.equipment(q),
    queryFn: () => apiFetch<EquipmentView[]>(`/api/equipment${qs(q)}`),
    enabled,
  });

/** What reaches a plant, system or vessel now: devices by the most specific way they get to it. */
export const useAffects = (type: "plant" | "system" | "vessel", id: string, enabled = true) =>
  useQuery({
    queryKey: gk.affects(type, id),
    queryFn: () => apiFetch<AffectsEntry[]>(`/api/affects${qs({ type, id })}`),
    enabled: enabled && id !== "",
  });

/** One product's photos, newest first: on its own page only, like equipment's. */
export const useProductPhotos = (id: string) =>
  useQuery({
    queryKey: ["product-photos", id] as const,
    queryFn: () => apiFetch<Photo[]>(`/api/photos${qs({ owner_type: "product", owner_id: id })}`),
    enabled: id !== "",
  });

/** One piece of equipment's own photos, newest first (under its detail key: every equipment change refreshes it). */
export const useEquipmentPhotos = (id: string) =>
  useQuery({
    queryKey: ["equipment-detail", id, "photos"] as const,
    queryFn: () => apiFetch<Photo[]>(`/api/photos${qs({ owner_type: "equipment", owner_id: id })}`),
    enabled: id !== "",
  });

export function useChangeEquipment<I, O>(fn: (input: I) => Promise<O>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSettled: () => {
      // Watts, hours, what it serves, its room or its price move the electricity and the money cards.
      // Places, batches and plants show it as gear icons.
      for (const k of [
        "equipment",
        "equipment-detail",
        "camera",
        "light",
        "affects",
        "costs",
        "prices",
        "purchases",
        "systems",
        "vessels",
        "batches",
        "plants",
        "tasks",
      ])
        void qc.invalidateQueries({ queryKey: [k] });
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

/** Remove one use (from the product page). Changes % left, the dose and the history lines. */
export function useDeleteUse() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiFetch<{ deleted: true }>(`/api/uses/${id}`, { method: "DELETE" }),
    onSettled: () => {
      // The timelines (under plants, systems and vessels), products, uses and the dose; a sowing's batch too.
      invalidateCare(qc, { tasks: false });
      void qc.invalidateQueries({ queryKey: ["batches"] });
    },
  });
}

/** Replace the products used on one care or treatment log. Changes % left and the history lines. */
export function useSetLogUses() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: UseSetInput) => apiFetch<UseView[]>("/api/uses", { method: "PUT", json: input }),
    onSettled: () => {
      // The timelines (under plants, systems and vessels), products, uses and the dose.
      invalidateCare(qc, { tasks: false });
    },
  });
}

/**
 * The dose prefill for a care scope at its own litres (the reservoir's volume, else last time's). Other litres are
 * worked out in the app with `doseAtLitres`, so stepping them needs no refetch and works offline. `kind` picks the
 * scope like the log would: a fertilize on a potted plant reads the plant's own last feed.
 */
export const useDose = (scope: CareScope, kind?: CareKind, enabled = true) =>
  useQuery({
    queryKey: gk.dose(scope, kind),
    queryFn: () => apiFetch<DoseSuggestion>(`/api/dose${qs({ scope_type: scope.type, scope_id: scope.id, kind })}`),
    enabled,
  });
