import type { ProductContainerInput, ProductView, UseView } from "@rhizel/shared";
import { type UnopenedLine, useUnopened } from "../../api/costQueries";
import { useOpenContainer } from "../../api/gearQueries";
import { currencySign, formatMoney, parseMoney, useCurrency } from "../../money";
import { strings } from "../../strings";
import { useToday } from "../care/careWords";
import { shortDay } from "../costs/rangeWords";
import { DateField } from "../DateField";
import { NumberField, num, str, TextField } from "../fields";
import { SaveForm } from "../SaveForm";
import { Skeleton } from "../Skeleton";

const S = strings.gear.product;
const P = strings.costs.price;
const locale = () => (typeof navigator === "undefined" ? "en-US" : navigator.language) || "en-US";

/** "line:<id>", "type" or "none". */
type Pick = string;
type Values = { size: string; day: string; pick: Pick; typed: string };

const sizeOk = (v: Values) => (num(v.size) ?? 0) > 0 && Number.isFinite(num(v.size));
const typedOk = (v: Values) => v.pick !== "type" || parseMoney(v.typed, locale()) !== null;

/** The price the pick gives this container, in minor units; null when it has none (or none typed yet). */
function pickedPrice(v: Values, lines: UnopenedLine[]): number | null {
  if (v.pick === "none") return null;
  if (v.pick === "type") return parseMoney(v.typed, locale());
  return lines.find((l) => `line:${l.line_id}` === v.pick)?.unit_minor ?? null;
}

/** "Each use of this bottle costs its share: 40 ml of 5 l = 0,71 zł." from the last use, when there is one. */
function eachUse(product: ProductView, use: UseView | undefined, size: number | undefined, price: number | null) {
  if (!use || !size || !(size > 0) || price === null) return null;
  const small = product.unit === "l" || product.unit === "kg" ? size * 1000 : size;
  const n = (x: number) => new Intl.NumberFormat(locale(), { maximumFractionDigits: 2 }).format(x);
  return {
    use: `${n(use.amount)} ${use.unit}`,
    size: `${n(size)} ${product.unit}`,
    cost: (use.amount / small) * price,
  };
}

/**
 * "Opened a new one": the size (as last time), the day (today) and its price: the oldest unopened line from a
 * purchase (preselected), a typed price (adds a purchase), or no price. Starts % left again from full.
 */
export function OpenContainerSheet({
  product,
  onDone,
}: {
  product: ProductView & { recent_uses?: UseView[] };
  onDone: () => void;
}) {
  const unopened = useUnopened(product.id);
  // The form starts once the lines are known, so the preselected one is really the oldest.
  if (unopened.isPending) return <Skeleton kind="cards" rows={1} />;
  // Couldn't load them: no price choice, and the server takes the oldest one itself.
  if (!unopened.data) return <OpenForm product={product} lines={null} onDone={onDone} />;
  const lines = [...unopened.data].sort((a, b) => a.bought_on.localeCompare(b.bought_on));
  return <OpenForm product={product} lines={lines} onDone={onDone} />;
}

function OpenForm({
  product,
  lines,
  onDone,
}: {
  product: ProductView & { recent_uses?: UseView[] };
  lines: UnopenedLine[] | null;
  onDone: () => void;
}) {
  const open = useOpenContainer(product.id);
  const today = useToday();
  const currency = useCurrency();
  const money = (minor: number) => formatMoney(minor, currency);
  const first = lines?.[0];
  return (
    <SaveForm<Values>
      initial={{
        size: str(product.container?.size),
        day: today,
        pick: first ? `line:${first.line_id}` : "none",
        typed: "",
      }}
      submitLabel={S.save}
      canSubmit={(v) => sizeOk(v) && typedOk(v)}
      onSaved={onDone}
      onSave={(v) => {
        const body: ProductContainerInput = { size: num(v.size)!, opened_on: v.day };
        if (!lines) return open.mutateAsync(body);
        if (v.pick === "none") body.purchase_line_id = null;
        else if (v.pick === "type") body.price_minor = parseMoney(v.typed, locale())!;
        else body.purchase_line_id = v.pick.slice("line:".length);
        return open.mutateAsync(body);
      }}
      render={(v, set) => {
        const share = lines && eachUse(product, product.recent_uses?.[0], num(v.size), pickedPrice(v, lines));
        return (
          <>
            <NumberField
              label={S.containerSize}
              hint={strings.gear.units[product.unit]}
              decimal
              value={v.size}
              onChange={(size) => set({ ...v, size })}
            />
            <DateField label={S.openedOn} value={v.day} today={today} onChange={(day) => set({ ...v, day })} />
            {lines && (
              <fieldset className="field price-options">
                <legend className="field-label">{P.its}</legend>
                {lines.map((l, i) => (
                  <Option
                    key={l.line_id}
                    checked={v.pick === `line:${l.line_id}`}
                    onPick={() => set({ ...v, pick: `line:${l.line_id}` })}
                    title={P.fromLine(l.shop, shortDay(l.bought_on))}
                    sub={i === 0 ? P.unopened : undefined}
                    amount={money(l.unit_minor)}
                  />
                ))}
                <Option
                  checked={v.pick === "type"}
                  onPick={() => set({ ...v, pick: "type" })}
                  title={P.type}
                  sub={P.addsPurchase}
                />
                {v.pick === "type" && (
                  <TextField
                    label={P.typed}
                    inputMode="decimal"
                    autoFocus
                    unit={currencySign(currency)}
                    value={v.typed}
                    invalid={v.typed.trim() !== "" && !typedOk(v)}
                    hint={v.typed.trim() !== "" && !typedOk(v) ? P.bad : undefined}
                    onChange={(typed) => set({ ...v, typed })}
                  />
                )}
                <Option
                  checked={v.pick === "none"}
                  onPick={() => set({ ...v, pick: "none" })}
                  title={P.none}
                  sub={P.freeUses}
                />
              </fieldset>
            )}
            {share && (
              <p className="muted small" data-testid="each-use">
                {P.eachUse(share.use, share.size, money(Math.round(share.cost)))}
              </p>
            )}
          </>
        );
      }}
    />
  );
}

function Option({
  checked,
  onPick,
  title,
  sub,
  amount,
}: {
  checked: boolean;
  onPick: () => void;
  title: string;
  sub?: string;
  amount?: string;
}) {
  return (
    <label className="price-option">
      <input type="radio" name="its-price" checked={checked} onChange={onPick} />
      <span className="price-option-main">
        <span className="price-option-title">{title}</span>
        {sub && <span className="muted small">{sub}</span>}
      </span>
      {amount && <b className="price-option-amount tabular">{amount}</b>}
    </label>
  );
}
