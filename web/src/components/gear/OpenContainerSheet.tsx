import { type ProductContainerInput, type ProductView, toSmall, type UseView } from "@rhizel/shared";
import { type UnopenedLine, useUnopened } from "../../api/costQueries";
import { useOpenContainer } from "../../api/gearQueries";
import { browserLocale, currencySign, formatMoney, parseMoney, useCurrency } from "../../money";
import { strings } from "../../strings";
import { useToday } from "../care/careWords";
import { shortDay } from "../costs/rangeWords";
import { DateField } from "../DateField";
import { NumberField, num, str, TextField } from "../fields";
import { SaveForm } from "../SaveForm";

const S = strings.gear.product;
const P = strings.costs.price;

/** "line:<id>", "type" or "none". */
type Pick = string;
/** `pick` null: the grower hasn't chosen, so the default shows and nothing is sent (the server takes the oldest). */
type Values = { size: string; day: string; pick: Pick | null; typed: string };

const sizeOk = (v: Values) => (num(v.size) ?? 0) > 0 && Number.isFinite(num(v.size));
const typedOk = (v: Values) => v.pick !== "type" || parseMoney(v.typed, browserLocale()) !== null;
/** The oldest unopened line, else no price. */
const defaultPick = (lines: UnopenedLine[]): Pick => (lines[0] ? `line:${lines[0].line_id}` : "none");

/** The price the pick gives this container, in minor units; null when it has none (or none typed yet). */
function pickedPrice(pick: Pick, typed: string, lines: UnopenedLine[]): number | null {
  if (pick === "none") return null;
  if (pick === "type") return parseMoney(typed, browserLocale());
  return lines.find((l) => `line:${l.line_id}` === pick)?.unit_minor ?? null;
}

/** "Each use of this bottle costs its share: 40 ml of 5 l = 0,71 zł." from the last use, when there is one. */
function eachUse(product: ProductView, use: UseView | undefined, size: number | undefined, price: number | null) {
  if (!use || !size || !(size > 0) || price === null) return null;
  const n = (x: number) => new Intl.NumberFormat(browserLocale(), { maximumFractionDigits: 2 }).format(x);
  return {
    use: `${n(use.amount)} ${use.unit}`,
    size: `${n(size)} ${product.unit}`,
    cost: (use.amount / toSmall(size, product.unit)) * price,
  };
}

/**
 * "Opened a new one": the size (as last time), the day (today) and its price: the oldest unopened line from a
 * purchase (preselected), a typed price (adds a purchase), or no price. Starts % left again from full.
 * The price choice joins the form once the unopened lines are in; if they can't load it stays out.
 */
export function OpenContainerSheet({
  product,
  onDone,
}: {
  product: ProductView & { recent_uses?: UseView[] };
  onDone: () => void;
}) {
  const unopened = useUnopened(product.id);
  const open = useOpenContainer(product.id);
  const today = useToday();
  const currency = useCurrency();
  const money = (minor: number) => formatMoney(minor, currency);
  const lines = unopened.data ? [...unopened.data].sort((a, b) => a.bought_on.localeCompare(b.bought_on)) : null;
  return (
    <SaveForm<Values>
      initial={{ size: str(product.container?.size), day: today, pick: null, typed: "" }}
      submitLabel={S.save}
      canSubmit={(v) => sizeOk(v) && typedOk(v)}
      onSaved={onDone}
      onSave={(v) => {
        const body: ProductContainerInput = { size: num(v.size)!, opened_on: v.day };
        if (v.pick === "none") body.purchase_line_id = null;
        else if (v.pick === "type") body.price_minor = parseMoney(v.typed, browserLocale())!;
        else if (v.pick !== null) body.purchase_line_id = v.pick.slice("line:".length);
        return open.mutateAsync(body);
      }}
      render={(v, set) => {
        if (!lines) return <SizeAndDay v={v} set={set} product={product} today={today} />;
        const pick = v.pick ?? defaultPick(lines);
        const share = eachUse(product, product.recent_uses?.[0], num(v.size), pickedPrice(pick, v.typed, lines));
        return (
          <>
            <SizeAndDay v={v} set={set} product={product} today={today} />
            <fieldset className="field price-options">
              <legend className="field-label">{P.its}</legend>
              {lines.map((l, i) => (
                <Option
                  key={l.line_id}
                  checked={pick === `line:${l.line_id}`}
                  onPick={() => set({ ...v, pick: `line:${l.line_id}` })}
                  title={P.fromLine(l.shop, shortDay(l.bought_on))}
                  sub={i === 0 ? P.unopened : undefined}
                  amount={money(l.unit_minor)}
                />
              ))}
              <Option
                checked={pick === "type"}
                onPick={() => set({ ...v, pick: "type" })}
                title={P.type}
                sub={P.addsPurchase}
              />
              {pick === "type" && (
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
                checked={pick === "none"}
                onPick={() => set({ ...v, pick: "none" })}
                title={P.none}
                sub={P.freeUses}
              />
            </fieldset>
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

function SizeAndDay({
  v,
  set,
  product,
  today,
}: {
  v: Values;
  set: (v: Values) => void;
  product: ProductView;
  today: string;
}) {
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
    </>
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
