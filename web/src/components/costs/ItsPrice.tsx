import type { ContainerPrice } from "@rhizel/shared";
import type { UnopenedLine } from "../../api/costQueries";
import { browserLocale, currencySign, formatMoney, parseMoney, useCurrency } from "../../money";
import { strings } from "../../strings";
import { TextField } from "../fields";
import { shortDay } from "./rangeWords";

const P = strings.costs.price;

/** "line:<id>", "type" or "none". */
export type PricePick = string;

/** The typed price, when "Type a price" is picked: minor units, null while it isn't an amount. */
export const typedMinor = (typed: string) => parseMoney(typed, browserLocale());
/** Whether the pick can be saved (a typed price must be an amount). */
export const pickOk = (pick: PricePick, typed: string) => pick !== "type" || typedMinor(typed) !== null;

/** The price a pick gives a container, in minor units; null when it has none (or none typed yet). */
export function pickedPrice(
  pick: PricePick,
  typed: string,
  lines: readonly { line_id: string; unit_minor: number }[],
): number | null {
  if (pick === "none") return null;
  if (pick === "type") return typedMinor(typed);
  return lines.find((l) => `line:${l.line_id}` === pick)?.unit_minor ?? null;
}

/** The body fields for a pick: a line, a typed price, or no price (purchase_line_id null). */
export function pickBody(
  pick: PricePick,
  typed: string,
): { purchase_line_id: string | null } | { price_minor: number } {
  if (pick === "type") return { price_minor: typedMinor(typed)! };
  if (pick === "none") return { purchase_line_id: null };
  return { purchase_line_id: pick.slice("line:".length) };
}

/** A container's current price as a line to keep picking. */
export const currentLine = (c: ContainerPrice): UnopenedLine => ({
  line_id: c.line_id,
  purchase_id: c.purchase_id,
  bought_on: c.bought_on,
  shop: c.shop,
  unit_minor: c.unit_minor,
  left: 0,
});

/**
 * "Its price" (board PhoneOpenNew): one row per purchase line with a container still to open (the first one marked
 * as the next one bought), "Type a price" (adds a purchase) with its box, and "No price". Opening a new one, changing
 * the price of the one on the shelf and adding a product all use it.
 */
export function ItsPrice({
  lines,
  pick,
  typed,
  onPick,
  onTyped,
  nextLabel = true,
}: {
  lines: readonly UnopenedLine[];
  pick: PricePick;
  typed: string;
  onPick: (p: PricePick) => void;
  onTyped: (t: string) => void;
  /** Mark the first line "The next one you bought, not opened yet". */
  nextLabel?: boolean;
}) {
  const currency = useCurrency();
  const bad = pick === "type" && typed.trim() !== "" && !pickOk(pick, typed);
  return (
    <fieldset className="field price-options">
      <legend className="field-label">{P.its}</legend>
      {lines.map((l, i) => (
        <Option
          key={l.line_id}
          checked={pick === `line:${l.line_id}`}
          onPick={() => onPick(`line:${l.line_id}`)}
          title={P.fromLine(l.shop, shortDay(l.bought_on))}
          sub={i === 0 && nextLabel ? P.unopened : undefined}
          amount={formatMoney(l.unit_minor, currency)}
        />
      ))}
      <Option checked={pick === "type"} onPick={() => onPick("type")} title={P.type} sub={P.addsPurchase} />
      <Option checked={pick === "none"} onPick={() => onPick("none")} title={P.none} sub={P.freeUses} />
      {pick === "type" && (
        <div className="price-typed">
          <TextField
            label={P.typed}
            required
            inputMode="decimal"
            autoFocus
            unit={currencySign(currency)}
            value={typed}
            invalid={bad}
            hint={bad ? P.bad : undefined}
            onChange={onTyped}
          />
        </div>
      )}
    </fieldset>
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
