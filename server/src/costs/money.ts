import { currencyForLocale } from "@rhizel/shared";
import type { Config } from "../config.js";
import type { Executor } from "../db/client.js";
import { getSettings } from "../settings/service.js";

/** Products of decimals miss exact halves by float error (0.49999999...): settle at 6 places first. */
const settle = (n: number) => Number(n.toFixed(6));

/** Whole minor units, halves away from zero. */
export const roundMinor = (n: number) => {
  const x = settle(n);
  return Math.sign(x) * Math.round(Math.abs(x)) || 0;
};

export const sumOf = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

/**
 * Fractional amounts rounded to whole minor units that add up to `total` exactly (largest remainder, ties by
 * order). For the parts of a total that was rounded once: `total` is the rounded sum of non-negative `xs`, so it is
 * never below the sum of their floors.
 */
export function apportion(xs: number[], total: number): number[] {
  const exact = xs.map(settle);
  const out = exact.map(Math.floor);
  const order = exact.map((x, i) => ({ i, frac: x - Math.floor(x) })).sort((a, b) => b.frac - a.frac || a.i - b.i);
  let left = total - sumOf(out);
  for (let k = 0; left > 0 && order.length; k = (k + 1) % order.length, left--) {
    const i = order[k]!.i;
    out[i] = out[i]! + 1;
  }
  return out;
}

/** The grower's zone and currency (the server locale's when none is set yet). */
export async function moneyContext(db: Executor, config: Config): Promise<{ tz: string; currency: string }> {
  const s = await getSettings(db, config);
  return {
    tz: s.timezone,
    currency: s.currency ?? currencyForLocale(Intl.DateTimeFormat().resolvedOptions().locale),
  };
}

/** "9,13 zł" in the given locale. */
export function formatMoney(minor: number, currency: string, locale: string): string {
  return new Intl.NumberFormat(locale, { style: "currency", currency }).format(minor / 100);
}

/** A first `Accept-Language` tag the runtime knows, else English. */
export function localeFrom(header: string | undefined): string {
  const tag = header?.split(",")[0]?.split(";")[0]?.trim();
  try {
    if (tag && Intl.NumberFormat.supportedLocalesOf([tag]).length > 0) return tag;
  } catch {
    // A malformed tag.
  }
  return "en";
}
