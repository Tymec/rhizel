import { type HarvestView, type PartDetail, todayIn } from "@rhizel/shared";
import { useSettings } from "../../api/careQueries";
import { type MarketPrice, useMarketPrices } from "../../api/costQueries";
import { useHarvests } from "../../api/plantQueries";
import { strings } from "../../strings";
import { shortDay, useToday } from "../care/careWords";

const M = strings.costs.money;

/**
 * A part's detail in the board wording. Phone (PhonePlant): "LED panel, air pump · its share of tote A",
 * "Batch 12 Aug · 1 of 2 plants that made it". Wide (PcPlant): "LED panel, air pump", "batch 12 Aug, 1 of 2 plants".
 */
export function partText(d: PartDetail, wide: boolean): string {
  if (d.batches.length > 0)
    return d.batches
      .map((b) =>
        wide
          ? M.batchShort(shortDay(b.sown_on), 1, b.plants)
          : b.plants >= 1
            ? M.batchShare(M.batch(shortDay(b.sown_on)), 1, b.plants)
            : M.batch(shortDay(b.sown_on)),
      )
      .join(", ");
  if (d.names.length === 0) return "";
  const names = M.names(d.names, d.more);
  return !wide && d.via ? M.itsShare(names, d.via.name) : names;
}

/** The latest per-kg average price on or before `day`. */
export function perKgOn(prices: MarketPrice[] | undefined, day: string): number | null {
  const on = (prices ?? []).filter((p) => p.from_on <= day && p.per_kg !== null);
  on.sort((a, b) => (a.from_on < b.from_on ? 1 : -1));
  return on[0]?.per_kg ?? null;
}

export const harvestAmount = (h: HarvestView) =>
  h.weight_g !== null ? `${Math.round(h.weight_g)} g` : h.count !== null ? M.pieces(h.count) : "";

/**
 * What a plant's harvests were worth: the valued ones, their grams, today's average per-kg price (for "Valued at"),
 * and the one per-kg price they were all valued at (null unless every valued harvest went per kg at the same price).
 */
export function useHarvestValue(plantId: string, speciesId: string) {
  const harvests = useHarvests(plantId);
  const prices = useMarketPrices(speciesId);
  const tz = useSettings().data?.timezone;
  const today = useToday();
  const valued = (harvests.data?.harvests ?? []).filter((h) => h.value_minor !== null);
  const kgNow = perKgOn(prices.data, today);
  const byKg = valued.some((h) => h.value_from === "per_kg");
  const kgs = new Set(
    valued.map((h) => (h.value_from === "per_kg" ? perKgOn(prices.data, todayIn(tz, new Date(h.time))) : null)),
  );
  const [only] = [...kgs];
  const oneKg = valued.length > 0 && kgs.size === 1 && only != null ? only : null;
  const grams = Math.round(valued.reduce((a, h) => a + (h.weight_g ?? 0), 0));
  return { valued, kgNow, byKg, oneKg, grams };
}
