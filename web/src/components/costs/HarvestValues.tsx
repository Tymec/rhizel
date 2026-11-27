import { Link } from "react-router";
import { formatMoney, formatUnitPrice, useCurrency } from "../../money";
import { strings } from "../../strings";
import { shortDay } from "../care/careWords";
import { harvestAmount, useHarvestValue } from "./moneyWords";

const H = strings.costs.harvests;

/**
 * Inside the plant's Harvests card (board PhonePlant): the latest valued harvests with what each was worth, and
 * "Valued at 40 zł/kg (basil, average price). Change". Nothing when no harvest has a value.
 */
export function HarvestValues({ plantId, species }: { plantId: string; species: { id: string; common: string } }) {
  const currency = useCurrency();
  const v = useHarvestValue(plantId, species.id);
  if (v.valued.length === 0) return null;
  return (
    <div data-testid="harvest-values">
      <ul className="money-parts">
        {v.valued.slice(0, 5).map((h) => (
          <li key={h.id}>
            <span>{strings.costs.money.harvestRow(shortDay(h.time), harvestAmount(h))}</span>
            <b className="tabular money-in">{formatMoney(h.value_minor!, currency)}</b>
          </li>
        ))}
      </ul>
      {v.byKg && v.kgNow !== null && (
        <p className="muted small money-note">
          {H.valuedAt(formatUnitPrice(v.kgNow, currency), species.common.toLocaleLowerCase())}{" "}
          <Link to={`/settings/species/${species.id}`}>{H.change}</Link>
        </p>
      )}
    </div>
  );
}
