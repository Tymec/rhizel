import type { HarvestView, ScopeMoney, ScopeQuery } from "@rhizel/shared";
import { useId } from "react";
import { Link } from "react-router";
import { type MarketPrice, useMarketPrices, useScopeMoney } from "../../api/costQueries";
import { useHarvests } from "../../api/plantQueries";
import { formatMoney, formatUnitPrice, useCurrency } from "../../money";
import { strings } from "../../strings";
import { useWide } from "../../useWide";
import { shortDay, useToday } from "../care/careWords";
import { RentBadge } from "./RentBadge";

const M = strings.costs.money;

type Props =
  | { variant: "plant"; scope: { type: "plant"; id: string }; species: { id: string; common: string } }
  | { variant: "place"; scope: ScopeQuery };

/**
 * A plant's or a place's money (boards PhonePlant, PcPlant, PcSystem). Hidden until the scope has cost or given
 * back anything.
 */
export function MoneyCard(props: Props) {
  const money = useScopeMoney(props.scope);
  const data = money.data;
  if (!data || (data.lifetime_minor <= 0 && data.gave_back_minor <= 0)) return null;
  // Biggest part first (the server sends them so; kept here so the card never depends on it).
  const m = { ...data, parts: [...data.parts].sort((a, b) => b.minor - a.minor) };
  return props.variant === "plant" ? (
    <PlantMoney m={m} plantId={props.scope.id} species={props.species} />
  ) : (
    <PlaceMoney m={m} />
  );
}

/** The latest per-kg average price on or before today. */
function perKgOn(prices: MarketPrice[] | undefined, today: string): number | null {
  const on = (prices ?? []).filter((p) => p.from_on <= today && p.per_kg !== null);
  on.sort((a, b) => (a.from_on < b.from_on ? 1 : -1));
  return on[0]?.per_kg ?? null;
}

const grams = (h: HarvestView) =>
  h.weight_g !== null ? `${Math.round(h.weight_g)} g` : h.count !== null ? strings.costs.grownParts(0, h.count) : "";

function PlantMoney({
  m,
  plantId,
  species,
}: {
  m: ScopeMoney;
  plantId: string;
  species: { id: string; common: string };
}) {
  const wide = useWide();
  const id = useId();
  const currency = useCurrency();
  const today = useToday();
  const harvests = useHarvests(plantId);
  const prices = useMarketPrices(species.id);
  const money = (minor: number) => formatMoney(minor, currency);
  const kg = perKgOn(prices.data, today);
  const kgText = kg !== null ? formatUnitPrice(kg, currency) : null;
  const valued = (harvests.data?.harvests ?? []).filter((h) => h.value_minor !== null);
  const valuedByKg = valued.some((h) => h.value_from === "per_kg");
  const valuedGrams = Math.round(valued.reduce((a, h) => a + (h.weight_g ?? 0), 0));
  const badgeShown = m.badge !== null;
  const meter = badgeShown && m.badge!.tier !== "good_looks" && (
    <div className="money-meter" role="img" aria-label={M.paidBack(m.badge!.pct)}>
      <i style={{ width: `${Math.min(100, Math.max(0, m.badge!.pct))}%` }} />
    </div>
  );
  const totals = (
    <>
      <div className="money-io">
        <div>
          <div className="cost-lab">{M.cost}</div>
          <div className="cost-mid tabular">{money(m.lifetime_minor)}</div>
        </div>
        <div>
          <div className="cost-lab">{M.gaveBack}</div>
          <div className="cost-mid tabular money-in">{money(m.gave_back_minor)}</div>
        </div>
      </div>
      {meter}
      <RentBadge badge={m.badge} />
    </>
  );
  const since = m.since && <span className="muted small">{M.since(shortDay(m.since))}</span>;

  if (wide)
    return (
      <section className="kit-card kit-card-pad money-card" aria-labelledby={`${id}h`} data-money>
        <div className="money-head">
          <h2 id={`${id}h`} className="money-h2">
            {M.moneySoFar}
          </h2>
          {since}
        </div>
        {totals}
        <ul className="money-parts">
          {m.parts.map((p) => (
            <li key={p.part} data-testid="money-part">
              <span>
                {M.parts[p.part]}
                {p.detail && <span className="muted small"> · {p.detail}</span>}
              </span>
              <b className="tabular">{money(p.minor)}</b>
            </li>
          ))}
          {valued.length > 0 && (
            <li>
              <span>
                {M.harvests}{" "}
                <span className="muted small">· {M.harvestsAt(valuedGrams, valuedByKg ? kgText : null)}</span>
              </span>
              <b className="tabular money-in">{money(m.gave_back_minor)}</b>
            </li>
          )}
        </ul>
      </section>
    );

  return (
    <>
      <section className="kit-card kit-card-pad money-card" aria-labelledby={`${id}h`} data-money>
        <div className="money-head">
          <h2 id={`${id}h`} className="money-h2">
            {M.soFar}
          </h2>
          {since}
        </div>
        {totals}
      </section>
      {m.parts.length > 0 && (
        <section className="kit-card kit-card-pad money-card" aria-labelledby={`${id}p`}>
          <h2 id={`${id}p`} className="money-h2">
            {M.whereItsCostCameFrom}
          </h2>
          <ul className="money-parts">
            {m.parts.map((p) => (
              <li key={p.part} data-testid="money-part">
                <span className="money-part-name">
                  {M.parts[p.part]}
                  {p.detail && <span className="muted small">{p.detail}</span>}
                </span>
                <b className="tabular">{money(p.minor)}</b>
              </li>
            ))}
          </ul>
        </section>
      )}
      {valued.length > 0 && (
        <section className="kit-card kit-card-pad money-card" aria-labelledby={`${id}v`}>
          <h2 id={`${id}v`} className="money-h2">
            {strings.costs.harvests.title}
          </h2>
          <ul className="money-parts">
            {valued.slice(0, 5).map((h) => (
              <li key={h.id}>
                <span>{M.harvestRow(shortDay(h.time), grams(h))}</span>
                <b className="tabular money-in">{money(h.value_minor!)}</b>
              </li>
            ))}
          </ul>
          {valuedByKg && kgText && (
            <p className="muted small money-note">
              {strings.costs.harvests.valuedAt(kgText, species.common.toLocaleLowerCase())}{" "}
              <Link to={`/settings/species/${species.id}`}>{strings.costs.harvests.change}</Link>
            </p>
          )}
        </section>
      )}
    </>
  );
}

function PlaceMoney({ m }: { m: ScopeMoney }) {
  const id = useId();
  const currency = useCurrency();
  const money = (minor: number) => formatMoney(minor, currency);
  const p = m.passed_on;
  const passed =
    p && p.month_minor > 0
      ? p.month_minor === m.month_minor
        ? M.allOfIt(p.plants)
        : M.someOfIt(money(p.month_minor), p.plants)
      : null;
  // The parts are all-time; they are this month's only when everything happened this month.
  const parts =
    m.month_minor > 0 && m.month_minor === m.lifetime_minor && m.parts.length > 0
      ? M.partsThisMonth(m.parts.map((x) => `${M.parts[x.part]} ${money(x.minor)}`).join(" · "))
      : null;
  const line = [passed, parts].filter(Boolean).join(" ");
  return (
    <section className="kit-card kit-card-pad money-card" aria-labelledby={`${id}h`} data-money>
      <div className="money-head">
        <h2 id={`${id}h`} className="money-h2">
          {M.title}
        </h2>
        <Link className="small" to="/costs">
          {M.seeInCosts}
        </Link>
      </div>
      <div className="money-io">
        <div>
          <div className="cost-lab">{M.thisMonth}</div>
          <div className="cost-mid tabular">{money(m.month_minor)}</div>
        </div>
        <div>
          <div className="cost-lab">{M.sinceItStarted}</div>
          <div className="cost-mid tabular">{money(m.lifetime_minor)}</div>
        </div>
      </div>
      {line && <p className="muted small money-note">{line}</p>}
    </section>
  );
}
