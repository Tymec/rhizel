import type { ScopeMoney, ScopeQuery } from "@rhizel/shared";
import { useId } from "react";
import { Link } from "react-router";
import { useScopeMoney } from "../../api/costQueries";
import { useExtras } from "../../extras";
import { formatMoney, formatUnitPrice, useCurrency } from "../../money";
import { strings } from "../../strings";
import { useWide } from "../../useWide";
import { shortDay } from "../care/careWords";
import { Icon } from "../icons";
import { partText, useHarvestValue } from "./moneyWords";
import { RentBadge } from "./RentBadge";

const M = strings.costs.money;

type Props =
  | { variant: "plant"; scope: { type: "plant"; id: string }; species: { id: string } }
  | {
      variant: "place";
      scope: ScopeQuery;
      /** A vessel's room: Costs has no page for a vessel, so its link opens the room's. */
      room?: { id: string; name: string };
      /** Without the section and the card frame, for a fold that is the frame ("See in Costs" goes under the numbers). */
      bare?: boolean;
    };

/**
 * A plant's or a place's money (boards PhonePlant, PcPlant, PcSystem). Hidden until the scope has cost or given
 * back anything. The card is optional: while loading or when the query fails it simply isn't shown (no retry UI).
 */
export function MoneyCard(props: Props) {
  const { costs } = useExtras();
  const money = useScopeMoney(props.scope, costs);
  const data = money.data;
  if (!costs || !data || (data.lifetime_minor <= 0 && data.gave_back_minor <= 0)) return null;
  // Biggest part first (the server sends them so; kept here so the card never depends on it).
  const sorted = (parts: ScopeMoney["parts"]) => [...parts].sort((a, b) => b.minor - a.minor);
  const m = { ...data, parts: sorted(data.parts), month_parts: sorted(data.month_parts) };
  return props.variant === "plant" ? (
    <PlantMoney m={m} plantId={props.scope.id} speciesId={props.species.id} />
  ) : (
    <PlaceMoney m={m} bare={props.bare} link={costsLink(props.scope, props.room)} />
  );
}

/** Where a place's card leads in Costs, and what its link says. */
function costsLink(scope: ScopeQuery, room?: { id: string; name: string }): { to: string; label: string } {
  if (scope.type === "room" || scope.type === "system")
    return { to: `/costs?${scope.type}=${scope.id}`, label: M.seeInCosts };
  if (room) return { to: `/costs?room=${room.id}`, label: M.seeRoomInCosts(room.name) };
  return { to: "/costs", label: M.seeInCosts };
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
  const hasBreakdown = m.parts.length > 0 || (wide && value.valued.length > 0);
  const count = m.parts.length + (wide && value.valued.length > 0 ? 1 : 0);

  return (
    <section className="stack-tight" aria-labelledby={`${id}h`} data-money>
      <div className="section-h">
        <h2 id={`${id}h`}>{M.moneySoFar}</h2>
        {since}
      </div>
      <div className="kit-card money-card">
        {totals}
        {hasBreakdown && (
          <details className="money-parts-fold">
            <summary>
              <span>{M.whereItsCostCameFrom}</span>
              <span className="money-parts-fold-end" aria-hidden="true">
                <span className="muted small tabular">{count}</span>
                <Icon name="down" size={16} />
              </span>
            </summary>
            <ul className="money-parts">
              {m.parts.map((p) => {
                const detail = partText(p.detail, wide);
                return (
                  <li key={p.part} data-testid="money-part">
                    {wide ? (
                      <span>
                        {M.parts[p.part]}
                        {detail && <span className="muted small"> · {detail}</span>}
                      </span>
                    ) : (
                      <span className="money-part-name">
                        {M.parts[p.part]}
                        {detail && <span className="muted small">{detail}</span>}
                      </span>
                    )}
                    <b className="tabular">{money(p.minor)}</b>
                  </li>
                );
              })}
              {wide && value.valued.length > 0 && (
                <li data-testid="money-harvests">
                  <span>
                    {strings.plant.harvests}{" "}
                    <span className="muted small">
                      ·{" "}
                      {M.harvestsAt(value.grams, value.oneKg !== null ? formatUnitPrice(value.oneKg, currency) : null)}
                    </span>
                  </span>
                  <b className="tabular money-in">{money(m.gave_back_minor)}</b>
                </li>
              )}
            </ul>
          </details>
        )}
      </div>
    </section>
  );
}

function PlaceMoney({ m, bare, link }: { m: ScopeMoney; bare?: boolean; link: { to: string; label: string } }) {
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
  const numbers = (
    <>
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
    </>
  );
  if (bare)
    return (
      <div className="money-bare" data-money>
        {numbers}
        <Link to={link.to} className="money-bare-link">
          {link.label}
        </Link>
      </div>
    );
  return (
    <section className="stack-tight" aria-labelledby={`${id}h`} data-money>
      <div className="section-h">
        <h2 id={`${id}h`}>{M.title}</h2>
        <Link to={link.to}>{link.label}</Link>
      </div>
      <div className="kit-card money-card">{numbers}</div>
    </section>
  );
}
