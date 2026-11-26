import { useEffect, useRef, useState } from "react";
import { type PriceLink, usePrice, useSetPrice, useSetPriceOf } from "../../api/costQueries";
import { currencySign, moneyInput, parseMoney, useCurrency } from "../../money";
import { strings } from "../../strings";
import { TextField } from "../fields";
import { useToast } from "../Toast";

const P = strings.costs.price;
const locale = () => (typeof navigator === "undefined" ? "en-US" : navigator.language) || "en-US";

/** What the box holds → minor units; "" is no price (null); garbage is undefined. */
export const typedPrice = (text: string): number | null | undefined =>
  text.trim() === "" ? null : (parseMoney(text, locale()) ?? undefined);
/** Empty or an amount: the form can save. */
export const priceOk = (text: string) => typedPrice(text) !== undefined;

function Box({ value, onChange, onBlur }: { value: string; onChange: (v: string) => void; onBlur?: () => void }) {
  const currency = useCurrency();
  const ok = priceOk(value);
  return (
    <TextField
      label={P.label}
      inputMode="decimal"
      placeholder={P.optional}
      unit={currencySign(currency)}
      value={value}
      invalid={!ok}
      hint={ok ? undefined : P.bad}
      onChange={onChange}
      onBlur={onBlur}
    />
  );
}

/**
 * The price of a thing being created: the form keeps the text, and after the thing is saved `useSaveNewPrice`
 * puts it with the new id. Empty: no price.
 */
export function NewPriceField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return <Box value={value} onChange={onChange} />;
}

/** Puts a new thing's typed price once it has an id. A failed put only says so: the thing itself is saved. */
export function useSaveNewPrice() {
  const set = useSetPriceOf();
  const toast = useToast();
  /** `boughtOn`: the day it was bought, when the thing knows it (else the server's today). */
  return async (link: PriceLink, text: string, boughtOn?: string | null) => {
    const amount = typedPrice(text);
    if (amount == null) return;
    try {
      await set.mutateAsync({ link, amount_minor: amount, ...(boughtOn ? { bought_on: boughtOn } : {}) });
    } catch {
      toast.show(P.notSaved);
    }
  };
}

/** The price of a thing that exists: shows its linked line's amount and saves a change on blur. Empty removes it. */
export function PriceField({ link }: { link: PriceLink }) {
  const price = usePrice(link);
  const set = useSetPrice(link);
  const toast = useToast();
  const current = price.data?.amount_minor ?? null;
  const [text, setText] = useState("");
  const touched = useRef(false);
  // The saved amount fills the box until the grower types.
  useEffect(() => {
    if (!touched.current) setText(current === null ? "" : moneyInput(current, locale()));
  }, [current]);
  const save = () => {
    const next = typedPrice(text);
    if (next === undefined || next === current || price.isPending) return;
    set.mutate(
      { amount_minor: next },
      {
        onSuccess: () => {
          touched.current = false;
        },
        onError: () => toast.show(P.notSaved),
      },
    );
  };
  return (
    <Box
      value={text}
      onChange={(v) => {
        touched.current = true;
        setText(v);
      }}
      onBlur={save}
    />
  );
}
