import { useId, useMemo, useState } from "react";
import { usePatchSettings } from "../../api/careQueries";
import { useEnergyPrices, useSetEnergyPrice } from "../../api/costQueries";
import { useToday } from "../../components/care/careWords";
import { longDay } from "../../components/costs/rangeWords";
import { DateField } from "../../components/DateField";
import { TextField } from "../../components/fields";
import { errorText } from "../../components/SaveForm";
import { useToast } from "../../components/Toast";
import { currencySign, formatUnitPrice, parseUnitPrice, useCurrency } from "../../money";
import { strings } from "../../strings";

const M = strings.costs.settings;
const locale = () => (typeof navigator === "undefined" ? "en-US" : navigator.language) || "en-US";

/** For browsers without Intl.supportedValuesOf. */
const FALLBACK = [
  "AUD",
  "BRL",
  "CAD",
  "CHF",
  "CNY",
  "CZK",
  "DKK",
  "EUR",
  "GBP",
  "HUF",
  "INR",
  "JPY",
  "MXN",
  "NOK",
  "NZD",
  "PLN",
  "SEK",
  "UAH",
  "USD",
  "ZAR",
];

function currencyCodes(): string[] {
  try {
    const all = Intl.supportedValuesOf("currency");
    return all.length ? all : FALLBACK;
  } catch {
    return FALLBACK;
  }
}

/** "Polish złoty (PLN)"; the bare code where the browser has no name for it. */
function currencyName(code: string): string {
  try {
    const name = new Intl.DisplayNames([locale()], { type: "currency" }).of(code);
    return name && name !== code ? `${name} (${code})` : code;
  } catch {
    return code;
  }
}

/** Settings › Money: the currency, and the electricity price with its history. */
export function Money() {
  return (
    <>
      <CurrencyCard />
      <ElectricityCard />
    </>
  );
}

function CurrencyCard() {
  const currency = useCurrency();
  const save = usePatchSettings();
  const toast = useToast();
  const id = useId();
  const codes = useMemo(() => {
    const all = currencyCodes();
    return all.includes(currency) ? all : [currency, ...all];
  }, [currency]);
  return (
    <div className="kit-card kit-card-pad stack-tight">
      <label className="field-label" htmlFor={id}>
        {M.currency}
      </label>
      <select
        id={id}
        value={currency}
        disabled={save.isPending}
        onChange={(e) => save.mutate({ currency: e.target.value }, { onError: (err) => toast.show(errorText(err)) })}
      >
        {codes.map((c) => (
          <option key={c} value={c}>
            {currencyName(c)}
          </option>
        ))}
      </select>
      <small className="muted">{M.currencyHint}</small>
    </div>
  );
}

/** The price in force (newest), older ones as "Before {the next one's day}", and "New price from…". */
function ElectricityCard() {
  const prices = useEnergyPrices();
  const currency = useCurrency();
  const rows = prices.data ?? [];
  const [adding, setAdding] = useState(false);
  const now = rows[0];
  const money = (v: number) => formatUnitPrice(v, currency);
  return (
    <div className="kit-card kit-card-pad stack-tight">
      <h2 className="money-h2">{M.electricity}</h2>
      {prices.error && <p className="form-error">{errorText(prices.error)}</p>}
      {now && (
        <dl className="money-now" data-testid="kwh-now">
          <div>
            <dt className="field-label">{M.perKwh}</dt>
            <dd className="tabular">{money(now.per_kwh)}</dd>
          </div>
          <div>
            <dt className="field-label">{M.from}</dt>
            <dd>{longDay(now.from_on)}</dd>
          </div>
        </dl>
      )}
      {rows.length > 1 && (
        <ul className="money-history" data-testid="kwh-history">
          {rows.slice(1).map((r, i) => (
            <li key={r.id}>
              <span className="muted">{M.before(longDay(rows[i]!.from_on))}</span>
              <span className="tabular">{money(r.per_kwh)}</span>
            </li>
          ))}
        </ul>
      )}
      {prices.data && (adding || rows.length === 0) ? (
        <NewKwhPrice currency={currency} onDone={() => setAdding(false)} canCancel={rows.length > 0} />
      ) : (
        prices.data && (
          <button type="button" className="button-soft" onClick={() => setAdding(true)}>
            {M.newPriceFrom}
          </button>
        )
      )}
      <small className="muted">{M.keepsOld}</small>
    </div>
  );
}

function NewKwhPrice({ currency, onDone, canCancel }: { currency: string; onDone: () => void; canCancel: boolean }) {
  const today = useToday();
  const save = useSetEnergyPrice();
  const toast = useToast();
  const [day, setDay] = useState<string | null>(null);
  const [text, setText] = useState("");
  const value = parseUnitPrice(text);
  const bad = text.trim() !== "" && (value === null || value > 100);
  return (
    <div className="stack-tight">
      <div className="money-two">
        <TextField
          label={M.perKwh}
          inputMode="decimal"
          unit={currencySign(currency)}
          value={text}
          invalid={bad}
          hint={bad ? strings.costs.price.bad : undefined}
          onChange={setText}
        />
        <DateField label={M.from} value={day ?? today} today={today} onChange={setDay} />
      </div>
      <button
        type="button"
        className="button-main"
        disabled={value === null || bad || save.isPending}
        onClick={() =>
          save.mutate(
            { from_on: day ?? today, per_kwh: value! },
            { onSuccess: onDone, onError: (err) => toast.show(errorText(err)) },
          )
        }
      >
        {M.savePrice}
      </button>
      {canCancel && (
        <button type="button" className="button-soft" onClick={onDone}>
          {strings.actions.cancel}
        </button>
      )}
    </div>
  );
}
