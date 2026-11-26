import { currencyForLocale } from "@rhizel/shared";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { usePatchSettings, useSettings } from "./api/careQueries";

/** The browser's language, for number and money formats. */
export const browserLocale = () => (typeof navigator === "undefined" ? "en-US" : navigator.language) || "en-US";

/** Query clients that already filled the currency this session (guards StrictMode and re-renders). A failed PATCH is not retried this session. */
const filled = new WeakSet<object>();

/** The money currency: the setting, else the one for the browser's locale (which is then saved once). */
export function useCurrency(): string {
  const qc = useQueryClient();
  const settings = useSettings();
  const patch = usePatchSettings();
  const guess = currencyForLocale(browserLocale());
  const loaded = settings.data !== undefined;
  const missing = loaded && settings.data?.currency == null;
  const { mutate } = patch;
  useEffect(() => {
    if (!missing || filled.has(qc)) return;
    filled.add(qc);
    mutate({ currency: guess });
  }, [missing, qc, guess, mutate]);
  return settings.data?.currency ?? guess;
}

/** The currency to show, without filling the setting (for lists that only sometimes show money). */
export function useShownCurrency(): string {
  return useSettings().data?.currency ?? currencyForLocale(browserLocale());
}

/** 18640, "PLN" → "186,40 zł" in a Polish locale. Intl uses no-break spaces; they are fine on screen. */
export function formatMoney(minor: number, currency: string, locale?: string): string {
  return new Intl.NumberFormat(locale ?? browserLocale(), { style: "currency", currency }).format(minor / 100);
}

const decimalOf = (locale: string): string => {
  try {
    return new Intl.NumberFormat(locale).formatToParts(1.1).find((p) => p.type === "decimal")?.value ?? ".";
  } catch {
    return ".";
  }
};

/**
 * What the grower typed → minor units. Takes "186,40", "186.40", "186,40 zł", "1 234,50", "1,234.50".
 * With both separators the last one is the decimal point; a lone one followed by 1–2 digits is the decimal;
 * followed by 3 it is a thousands mark unless the locale writes its decimal that way (so "1.234" in en is null:
 * three decimals are ambiguous there). Letters other than a currency symbol or code, empty, garbage or negative → null.
 */
export function parseMoney(text: string, locale?: string): number | null {
  if (/-|−/.test(text)) return null;
  // A currency sign or a 3-letter code around the number is fine; other letters are not.
  const bare = text.replace(/\p{Sc}/gu, "").replace(/(?<!\p{L})([A-Z]{3}|zł|zl)(?!\p{L})/gu, "");
  if (/\p{L}/u.test(bare)) return null;
  const t = text.replace(/[^\d.,]/g, "");
  if (!/\d/.test(t)) return null;
  const lastDot = t.lastIndexOf(".");
  const lastComma = t.lastIndexOf(",");
  let dec: string | null = null;
  if (lastDot >= 0 && lastComma >= 0) dec = lastDot > lastComma ? "." : ",";
  else {
    const sep = lastDot >= 0 ? "." : lastComma >= 0 ? "," : null;
    if (sep) {
      const after = t.length - t.lastIndexOf(sep) - 1;
      const once = t.indexOf(sep) === t.lastIndexOf(sep);
      if (once && after >= 1 && after <= 2) dec = sep;
      else if (once && after === 3) dec = sep === decimalOf(locale ?? browserLocale()) ? sep : null;
      else if (once && after === 0) dec = sep;
      else dec = null;
    }
  }
  let whole = t;
  let frac = "";
  if (dec) {
    const i = t.lastIndexOf(dec);
    whole = t.slice(0, i);
    frac = t.slice(i + 1);
  }
  if (/[.,]/.test(whole) && !/^\d{1,3}([.,])\d{3}(\1\d{3})*$/.test(whole)) return null;
  whole = whole.replace(/[.,]/g, "");
  if (frac.length > 2 || (whole === "" && frac === "")) return null;
  const n = Number(whole || "0") * 100 + Number(frac.padEnd(2, "0") || "0");
  return Number.isSafeInteger(n) ? n : null;
}

/** 5400 → "54,00": no sign, no grouping, for a box to edit. */
export function moneyInput(minor: number, locale?: string): string {
  return new Intl.NumberFormat(locale ?? browserLocale(), {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
    useGrouping: false,
  }).format(minor / 100);
}

/** A unit price (per kWh, per kg) in major units, up to 4 places: 1.1 → "1,10 zł", 0.6543 → "0,6543 zł", 40 → "40 zł". */
export function formatUnitPrice(value: number, currency: string, locale?: string): string {
  return new Intl.NumberFormat(locale ?? browserLocale(), {
    style: "currency",
    currency,
    minimumFractionDigits: Number.isInteger(value) ? 0 : 2,
    maximumFractionDigits: 4,
  }).format(value);
}

/** 1.1 → "1,10" for a box to edit (up to 4 places). */
export function unitPriceInput(value: number, locale?: string): string {
  return new Intl.NumberFormat(locale ?? browserLocale(), {
    minimumFractionDigits: 2,
    maximumFractionDigits: 4,
    useGrouping: false,
  }).format(value);
}

/**
 * A typed unit price → a number in major units, up to 4 places ("1,10", "0.6543", "40 zł"); a thousands mark is
 * not taken (unit prices are small). Empty, garbage, zero or negative → null.
 */
export function parseUnitPrice(text: string): number | null {
  if (/-|−/.test(text)) return null;
  const bare = text.replace(/\p{Sc}/gu, "").replace(/(?<!\p{L})([A-Z]{3}|zł|zl)(?!\p{L})/gu, "");
  if (/\p{L}/u.test(bare)) return null;
  const t = bare.replace(/\s/g, "").replace(",", ".");
  if (!/^\d+(\.\d{1,4})?$/.test(t) && !/^\.\d{1,4}$/.test(t)) return null;
  const n = Number(t);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** The currency's sign in this locale ("zł", "€"), for after a money box. */
export function currencySign(currency: string, locale?: string): string {
  try {
    return (
      new Intl.NumberFormat(locale ?? browserLocale(), { style: "currency", currency })
        .formatToParts(0)
        .find((p) => p.type === "currency")?.value ?? currency
    );
  } catch {
    return currency;
  }
}
