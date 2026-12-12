import { useRef, useState } from "react";
import { type PriceLink, usePrice, useSetPrice, useSetPriceOf } from "../../api/costQueries";
import { useExtras } from "../../extras";
import { browserLocale, currencySign, moneyInput, parseMoney, useCurrency } from "../../money";
import { strings } from "../../strings";
import { TextField } from "../fields";
import { useToast } from "../Toast";

const P = strings.costs.price;

/** What the box holds → minor units; "" is no price (null); garbage is undefined. */
const typedPrice = (text: string): number | null | undefined =>
  text.trim() === "" ? null : (parseMoney(text, browserLocale()) ?? undefined);
/** Empty or an amount: the form can save. */
export const priceOk = (text: string) => typedPrice(text) !== undefined;

/** The optional Price box (with the currency sign after it). The form it sits in saves it. */
export function PriceBox({
  value,
  onChange,
  disabled,
}: {
  value: string;
  onChange: (v: string) => void;
  /** While the saved price loads (so a box cleared too early can't be lost). */
  disabled?: boolean;
}) {
  const currency = useCurrency();
  const { costs } = useExtras();
  const ok = priceOk(value);
  if (!costs) return null;
  return (
    <TextField
      label={P.label}
      inputMode="decimal"
      placeholder={P.optional}
      unit={currencySign(currency)}
      value={value}
      invalid={!ok}
      hint={ok ? undefined : P.bad}
      disabled={disabled}
      onChange={onChange}
    />
  );
}

/**
 * Puts a new thing's typed price once it has an id. A failed put shows a toast (from the mutation, so it shows even
 * after the sheet closed) and doesn't fail the form: the thing itself is saved, and "Try again" would make another.
 */
export function useSaveNewPrice() {
  const toast = useToast();
  const set = useSetPriceOf(() => toast.show(P.notSaved));
  /** `boughtOn`: the day it was bought, when the thing knows it (else the server's today). */
  return async (link: PriceLink, text: string, boughtOn?: string | null) => {
    const amount = typedPrice(text);
    if (amount == null) return;
    await set
      .mutateAsync({ link, amount_minor: amount, ...(boughtOn ? { bought_on: boughtOn } : {}) })
      .catch(() => undefined);
  };
}

/**
 * The price of a thing that exists, saved with the form it sits in: `text` is the box (the saved amount until the
 * grower types), `ok` gates the form's Save, and `save()` (awaited in the form's onSave) puts a changed price;
 * an emptied box removes it. A failed put shows a toast and rejects, so the form offers "Try again".
 */
export function useEditPrice(link: PriceLink) {
  const toast = useToast();
  const price = usePrice(link);
  const set = useSetPrice(link, () => toast.show(P.notSaved));
  const current = price.data?.amount_minor ?? null;
  // null: untouched, the box shows the saved amount.
  const [typed, setTyped] = useState<string | null>(null);
  const text = typed ?? (current === null ? "" : moneyInput(current, browserLocale()));
  // The amount a put is on its way with: a second submit doesn't send it again.
  const sending = useRef<number | null | undefined>(undefined);
  const save = async () => {
    if (typed === null) return;
    const next = typedPrice(typed);
    if (next === undefined || next === current || sending.current === next) return;
    sending.current = next;
    try {
      await set.mutateAsync({ amount_minor: next });
    } finally {
      sending.current = undefined;
    }
  };
  // Until the saved price is in, an emptied box can't be told from "no price": the box waits, and so does Save
  // (a price that fails to load doesn't hold the rest of the form hostage).
  const ready = link.id === "" || !price.isPending;
  return { text, setText: setTyped, ok: ready && priceOk(text), ready, save };
}
