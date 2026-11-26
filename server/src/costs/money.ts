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
 * order). For the parts of a total that was rounded once. Entries must be ≥ 0 and `total` at least the sum of their
 * floors (true when it is the rounded sum of the entries); anything else throws.
 */
export function apportion(xs: number[], total: number): number[] {
  const exact = xs.map(settle);
  if (exact.some((x) => !(x >= 0))) throw new Error("apportion: entries must be zero or more");
  const out = exact.map(Math.floor);
  if (total < sumOf(out)) throw new Error("apportion: the total is below the sum of the whole parts");
  const order = exact.map((x, i) => ({ i, frac: x - Math.floor(x) })).sort((a, b) => b.frac - a.frac || a.i - b.i);
  let left = total - sumOf(out);
  for (let k = 0; left > 0 && order.length; k = (k + 1) % order.length, left--) {
    const i = order[k]!.i;
    out[i] = out[i]! + 1;
  }
  return out;
}

/**
 * The grower's zone, currency and the locale to write money in: the request's (`locale`, from Accept-Language),
 * else the server process's. With no currency set yet, that locale's currency.
 */
export async function moneyContext(
  db: Executor,
  config: Config,
  locale?: string,
): Promise<{ tz: string; currency: string; locale: string }> {
  const s = await getSettings(db, config);
  const loc = locale ?? Intl.DateTimeFormat().resolvedOptions().locale;
  return { tz: s.timezone, currency: s.currency ?? currencyForLocale(loc), locale: loc };
}

/** Formats minor amounts in the grower's currency and the locale moneyContext picks. */
export async function moneyFormatter(db: Executor, config: Config, locale?: string) {
  const { currency, locale: loc } = await moneyContext(db, config, locale);
  return (minor: number) => formatMoney(minor, currency, loc);
}

/** "9,13 zł" in the given locale. */
export function formatMoney(minor: number, currency: string, locale: string): string {
  return new Intl.NumberFormat(locale, { style: "currency", currency }).format(minor / 100);
}

/** A first `Accept-Language` tag the runtime knows; undefined when none. */
export function localeFrom(header: string | undefined): string | undefined {
  const tag = header?.split(",")[0]?.split(";")[0]?.trim();
  try {
    if (tag && Intl.NumberFormat.supportedLocalesOf([tag]).length > 0) return tag;
  } catch {
    // A malformed tag.
  }
  return undefined;
}
