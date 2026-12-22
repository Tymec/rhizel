import type {
  CostRangeQuery,
  CostSummary,
  EnergyPriceInput,
  LinkType,
  MarketPriceInput,
  PriceInput,
  PurchaseInput,
  PurchasePatch,
  PurchaseView,
  ScopeMoney,
  ScopeQuery,
  SystemCosts,
} from "@rhizel/shared";
import { type QueryClient, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiRequestError, apiFetch, qs } from "./client";

// The server's views for the price tables (not in shared).
export type EnergyPrice = { id: string; from_on: string; per_kwh: number };
export type MarketPrice = { id: string; from_on: string; per_kg: number | null; per_piece: number | null };
export type PriceLine = { amount_minor: number; purchase_id: string; bought_on: string };
export type UnopenedLine = {
  line_id: string;
  purchase_id: string;
  bought_on: string;
  shop: string | null;
  unit_minor: number;
  left: number;
};
export type CostRange = CostRangeQuery;
export type PriceLink = { type: Exclude<LinkType, "product">; id: string };

const ck = {
  costs: (r: CostRange, room: string) => ["costs", "summary", room, r] as const,
  system: (r: CostRange, id: string) => ["costs", "system", id, r] as const,
  scope: (s: ScopeQuery) => ["costs", "scope", s.type, s.id] as const,
  purchase: (id: string) => ["purchases", "one", id] as const,
  price: (l: PriceLink) => ["prices", l.type, l.id] as const,
  unopened: (id: string) => ["prices", "unopened", id] as const,
  energy: ["energy-prices"] as const,
  market: (speciesId: string) => ["market-prices", speciesId] as const,
};

/**
 * Any money change can move the totals, the timelines' costs and the value shown on harvests (the timelines and
 * harvests live under ["plants"], ["systems"] and ["vessels"]).
 */
export function invalidateMoney(qc: QueryClient) {
  for (const k of ["costs", "plants", "systems", "vessels"]) void qc.invalidateQueries({ queryKey: [k] });
}

const rangeQs = (r: CostRange, room?: string) => qs({ preset: r.preset, from: r.from, to: r.to, room });

/** Switching the period keeps the cards in place until the new numbers arrive; another place's never stand in. */
const samePlace =
  (id: string) =>
  <T>(previous: T | undefined, query: { queryKey: readonly unknown[] } | undefined) =>
    query?.queryKey[2] === id ? previous : undefined;
/** A room or system that isn't there is an answer, not something to try again. */
const retryUnlessGone = (count: number, err: Error) =>
  !(err instanceof ApiRequestError && err.status === 404) && count < 2;

/** The whole home, or one room. */
export const useCostSummary = (range: CostRange, room = "", enabled = true) =>
  useQuery({
    queryKey: ck.costs(range, room),
    queryFn: () => apiFetch<CostSummary>(`/api/costs/summary${rangeQs(range, room || undefined)}`),
    placeholderData: samePlace(room),
    retry: retryUnlessGone,
    enabled,
  });
export const useSystemCosts = (range: CostRange, id: string) =>
  useQuery({
    queryKey: ck.system(range, id),
    queryFn: () => apiFetch<SystemCosts>(`/api/costs/system/${encodeURIComponent(id)}${rangeQs(range)}`),
    placeholderData: samePlace(id),
    retry: retryUnlessGone,
    enabled: id !== "",
  });
export const useScopeMoney = (scope: ScopeQuery, enabled = true) =>
  useQuery({
    queryKey: ck.scope(scope),
    queryFn: () => apiFetch<ScopeMoney>(`/api/costs/scope${qs({ type: scope.type, id: scope.id })}`),
    enabled: enabled && scope.id !== "",
  });

export const usePurchase = (id: string) =>
  useQuery({
    queryKey: ck.purchase(id),
    queryFn: () => apiFetch<PurchaseView>(`/api/purchases/${id}`),
    enabled: id !== "",
  });

/** A purchase change refetches the lists and ["prices"] (what the packet, equipment and plant Price fields read), then the money totals. */
function useChangePurchases<I, O>(fn: (input: I) => Promise<O>, onError?: (err: Error) => void) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    // On the mutation itself, so it fires even after the sheet that started it has closed.
    onError,
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["purchases"] });
      void qc.invalidateQueries({ queryKey: ["prices"] });
      // A product line's price shows on the product page (its open bottle's price).
      void qc.invalidateQueries({ queryKey: ["products"] });
      invalidateMoney(qc);
    },
  });
}

export const useCreatePurchase = () =>
  useChangePurchases((p: PurchaseInput) => apiFetch<PurchaseView>("/api/purchases", { method: "POST", json: p }));
export const usePatchPurchase = (id: string) =>
  useChangePurchases((p: PurchasePatch) =>
    apiFetch<PurchaseView>(`/api/purchases/${id}`, { method: "PATCH", json: p }),
  );
export const useDeletePurchase = (id: string) =>
  useChangePurchases(() => apiFetch<{ deleted: true }>(`/api/purchases/${id}`, { method: "DELETE" }));
/** Removes one receipt photo from a purchase. */
export function useDeleteReceipt() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (photoId: string) => apiFetch<void>(`/api/photos/${photoId}`, { method: "DELETE" }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ["purchases"] }),
  });
}

export const usePrice = (link: PriceLink) =>
  useQuery({
    queryKey: ck.price(link),
    queryFn: async () => (await apiFetch<{ price: PriceLine | null }>(`/api/prices/${link.type}/${link.id}`)).price,
    enabled: link.id !== "",
  });
/** `amount_minor: null` removes the price. */
export const useSetPrice = (link: PriceLink, onError?: (err: Error) => void) =>
  useChangePurchases(
    (p: PriceInput) => apiFetch<{ line: unknown }>(`/api/prices/${link.type}/${link.id}`, { method: "PUT", json: p }),
    onError,
  );
/** The price of something just created (its id is known only after saving it). */
export const useSetPriceOf = (onError?: (err: Error) => void) =>
  useChangePurchases(
    ({ link, ...p }: PriceInput & { link: PriceLink }) =>
      apiFetch<{ line: unknown }>(`/api/prices/${link.type}/${link.id}`, { method: "PUT", json: p }),
    onError,
  );
export const useUnopened = (productId: string) =>
  useQuery({
    queryKey: ck.unopened(productId),
    queryFn: () => apiFetch<UnopenedLine[]>(`/api/products/${productId}/unopened`),
    enabled: productId !== "",
  });

export const useEnergyPrices = () =>
  useQuery({ queryKey: ck.energy, queryFn: () => apiFetch<EnergyPrice[]>("/api/energy-prices") });

function useChangePrices<I, O>(key: readonly unknown[], fn: (input: I) => Promise<O>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: key });
      invalidateMoney(qc);
    },
  });
}

export const useSetEnergyPrice = () =>
  useChangePrices(ck.energy, (p: EnergyPriceInput) =>
    apiFetch<EnergyPrice>("/api/energy-prices", { method: "POST", json: p }),
  );

export const useMarketPrices = (speciesId: string) =>
  useQuery({
    queryKey: ck.market(speciesId),
    queryFn: () => apiFetch<MarketPrice[]>(`/api/species/${speciesId}/prices`),
    enabled: speciesId !== "",
  });
export const useSetMarketPrice = (speciesId: string) =>
  useChangePrices(ck.market(speciesId), (p: MarketPriceInput) =>
    apiFetch<MarketPrice>(`/api/species/${speciesId}/prices`, { method: "POST", json: p }),
  );
export const useDeleteMarketPrice = (speciesId: string) =>
  useChangePrices(ck.market(speciesId), (priceId: string) =>
    apiFetch<void>(`/api/species/${speciesId}/prices/${priceId}`, { method: "DELETE" }),
  );
