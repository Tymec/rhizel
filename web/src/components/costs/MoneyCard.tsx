import type { ScopeMoney, ScopeQuery } from "@rhizel/shared";
import { useId } from "react";
import { Link } from "react-router";
import { useScopeMoney } from "../../api/costQueries";
import { formatMoney, formatUnitPrice, useCurrency } from "../../money";
import { strings } from "../../strings";
import { useWide } from "../../useWide";
import { shortDay } from "../care/careWords";
import { partText, useHarvestValue } from "./moneyWords";
import { RentBadge } from "./RentBadge";

const M = strings.costs.money;

type Props =
  | { variant: "plant"; scope: { type: "plant"; id: string }; species: { id: string } }
  | { variant: "place"; scope: ScopeQuery };

/**
 * A plant's or a place's money (boards PhonePlant, PcPlant, PcSystem). Hidden until the scope has cost or given
 * back anything. The card is optional: while loading or when the query fails it simply isn't shown (no retry UI).
 */
export function MoneyCard(props: Props) {
  const money = useScopeMoney(props.scope);
  const data = money.data;
  if (!data || (data.lifetime_minor <= 0 && data.gave_back_minor <= 0)) return null;
  // Biggest part first (the server sends them so; kept here so the card never depends on it).
  const sorted = (parts: ScopeMoney["parts"]) => [...parts].sort((a, b) => b.minor - a.minor);
  const m = { ...data, parts: sorted(data.parts), month_parts: sorted(data.month_parts) };
  return props.variant === "plant" ? (
    <PlantMoney m={m} plantId={props.scope.id} speciesId={props.species.id} />
  ) : (
    <PlaceMoney m={m} />
  );
}

function PlantMoney({ m, plantId, speciesId }: { m: ScopeMoney; plantId: string; speciesId: string }) {
  const wide = useWide();
  const id = useId();
  const currency = useCurrency();
  const value = useHarvestValue(plantId, speciesId);
  const money = (minor: number) => formatMoney(minor, currency);
  const meter = m.badge && m.badge.tier !== "good_looks" && (
    <div className="money-meter" role="img" aria-label={M.paidBack(m.badge.pct)}>
      <i style={{ width: `${Math.min(100, Math.max(0, m.badge.pct))}%` }} />
    </div>
  );
  const since = m.since && <span className="muted small">{M.since(shortDay(m.since))}</span>;
  const head = (title: string) => (
    <div className="section-h">
      <h2 id={`${id}h`}>{title}</h2>
      {since}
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

  if (wide)
    return (
      <section className="stack-tight" aria-labelledby={`${id}h`} data-money>
        {head(M.moneySoFar)}
        <div className="kit-card kit-card-pad money-card">
          {totals}
          <ul className="money-parts">
            {m.parts.map((p) => {
              const detail = partText(p.detail, true);
              return (
                <li key={p.part} data-testid="money-part">
                  <span>
                    {M.parts[p.part]}
                    {detail && <span className="muted small"> · {detail}</span>}
                  </span>
                  <b className="tabular">{money(p.minor)}</b>
                </li>
              );
            })}
            {value.valued.length > 0 && (
              <li data-testid="money-harvests">
                <span>
                  {strings.plant.harvests}{" "}
                  <span className="muted small">
                    · {M.harvestsAt(value.grams, value.oneKg !== null ? formatUnitPrice(value.oneKg, currency) : null)}
                  </span>
                </span>
                <b className="tabular money-in">{money(m.gave_back_minor)}</b>
              </li>
            )}
          </ul>
        </div>
      </section>
    );

  return (
    <>
      <section className="stack-tight" aria-labelledby={`${id}h`} data-money>
        {head(M.moneySoFar)}
        <div className="kit-card kit-card-pad money-card">{totals}</div>
      </section>
      {m.parts.length > 0 && (
        <section className="stack-tight" aria-labelledby={`${id}p`}>
          <div className="section-h">
            <h2 id={`${id}p`}>{M.whereItsCostCameFrom}</h2>
          </div>
          <div className="kit-card kit-card-pad money-card">
            <ul className="money-parts">
              {m.parts.map((p) => {
                const detail = partText(p.detail, false);
                return (
                  <li key={p.part} data-testid="money-part">
                    <span className="money-part-name">
                      {M.parts[p.part]}
                      {detail && <span className="muted small">{detail}</span>}
                    </span>
                    <b className="tabular">{money(p.minor)}</b>
                  </li>
                );
              })}
            </ul>
          </div>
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
  const onIts = p ? M.onIts(p.plants, p.batches) : "";
  const passed =
    p && onIts && p.month_minor > 0
      ? p.month_minor === m.month_minor
        ? M.allOfIt(onIts)
        : M.someOfIt(money(p.month_minor), onIts)
      : null;
  const parts =
    m.month_parts.length > 0
      ? M.partsThisMonth(m.month_parts.map((x) => `${M.parts[x.part]} ${money(x.minor)}`).join(" · "))
      : null;
  const line = [passed, parts].filter(Boolean).join(" ");
  return (
    <section className="stack-tight" aria-labelledby={`${id}h`} data-money>
      <div className="section-h">
        <h2 id={`${id}h`}>{M.title}</h2>
        <Link to="/costs">{M.seeInCosts}</Link>
      </div>
      <div className="kit-card kit-card-pad money-card">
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
      </div>
    </section>
  );
}
