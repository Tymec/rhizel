import type { CostSummary, SystemCosts } from "@rhizel/shared";
import { Link } from "react-router";
import { formatMoney } from "../../money";
import { strings } from "../../strings";
import { Icon } from "../icons";
import { Card } from "../kit";
import { shortDay } from "./rangeWords";

const c = strings.costs;
const t = c.place;
const kwhText = (n: number) => new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(n);

type Money = (n: number) => string;

/** The place's name under the title; pressing it goes back to the whole home, on the same range. */
function Chip({ name, onClear }: { name: string; onClear: () => void }) {
  return (
    <button type="button" className="chip-button" aria-label={t.clear(name)} onClick={onClear}>
      {name}
      <Icon name="close" size={14} />
    </button>
  );
}

/** A room's chip row: what all rooms spent and, on a wide screen, what is in no room. */
export function PlaceChip({
  s,
  wide,
  money,
  onClear,
}: {
  s: CostSummary;
  wide: boolean;
  money: Money;
  onClear: () => void;
}) {
  const p = s.place!;
  const of = [
    t.ofAllRooms(money(p.all_minor)),
    wide && p.no_room_minor > 0 ? t.notInRoomShort(money(p.no_room_minor)) : "",
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <div className="costs-place">
      <Chip name={p.name} onClear={onClear} />
      <span className="muted small tabular">{of}</span>
    </div>
  );
}

export function NotCountedLines({ items }: { items: CostSummary["not_counted"] }) {
  if (items.length === 0) return null;
  return (
    <div className="costs-elec-foot">
      {items.map((n) => (
        <p key={n.equipment_id} className="costs-warn">
          {c.notCounted(n.name, c.why[n.reason])}{" "}
          <Link to={n.room_id ? `/places/${n.room_id}` : "/places"}>{c.fix[n.reason]}</Link>
        </p>
      ))}
    </div>
  );
}

/** One card in place of the empty sections, with the two ways out. */
function Nothing({
  title,
  sub,
  onAllTime,
  onShowAll,
  notCounted,
}: {
  title: string;
  sub: string;
  onAllTime?: () => void;
  onShowAll: () => void;
  notCounted: CostSummary["not_counted"];
}) {
  return (
    <Card pad className="costs-card">
      <b>{title}</b>
      <p className="muted small">{sub}</p>
      <div className="costs-place">
        {onAllTime && (
          <button type="button" className="button-outline" onClick={onAllTime}>
            {c.ranges.all}
          </button>
        )}
        <button type="button" className="button-outline" onClick={onShowAll}>
          {t.showAll}
        </button>
      </div>
      <NotCountedLines items={notCounted} />
    </Card>
  );
}

export const EmptyRoom = ({
  s,
  onAllTime,
  onShowAll,
}: {
  s: CostSummary;
  onAllTime?: () => void;
  onShowAll: () => void;
}) => (
  <Nothing
    title={t.nothing(s.place!.name)}
    sub={t.nothingSub}
    onAllTime={onAllTime}
    onShowAll={onShowAll}
    notCounted={s.not_counted}
  />
);

/** A room or system that was deleted, or a link that never pointed at one. */
export function PlaceGone({ kind, onShowAll }: { kind: "room" | "system"; onShowAll: () => void }) {
  return (
    <Card pad className="costs-card stack-tight">
      <b>{t.gone[kind]}</b>
      <div className="costs-place">
        <button type="button" className="button-outline" onClick={onShowAll}>
          {t.showAll}
        </button>
      </div>
    </Card>
  );
}

/** Costs for one system: its cost to run, counted as it is used, so it is not part of Spent. */
export function SystemView({
  s,
  wide,
  money,
  search,
  onClear,
  onAllTime,
}: {
  s: SystemCosts;
  wide: boolean;
  money: Money;
  search: URLSearchParams;
  onClear: () => void;
  onAllTime: () => void;
}) {
  const toRoom = new URLSearchParams(search);
  toRoom.delete("system");
  toRoom.delete("purchase");
  toRoom.set("room", s.place.room_id);
  const price = s.kwh_price === null ? null : formatMoney(Math.round(s.kwh_price * 100), s.currency);
  const share = price === null ? t.itsShare : t.itsShareAt(price);
  const onPlants =
    s.passed_on.plants > 0 && s.passed_on.minor > 0
      ? t.onItsPlants(s.passed_on.minor === s.total_minor ? null : money(s.passed_on.minor), s.passed_on.plants)
      : null;
  const grown = [c.grownParts(s.grown.grams, s.grown.pieces), wide && s.grown_minor > 0 ? t.grownBy : ""]
    .filter(Boolean)
    .join(", ");
  const empty = s.total_minor === 0 && s.grown_minor === 0 && s.electricity.length === 0 && s.used.length === 0;
  const chip = (
    <div className="costs-place">
      <Chip name={s.place.name} onClear={onClear} />
      <span className="muted small">
        {[t.inRoom(s.place.room), wide ? t.notSpent : ""].filter(Boolean).join(" · ")}
      </span>
    </div>
  );
  const seeRoom = (
    <Link to={`/costs?${toRoom}`} className="link-button">
      {t.see(s.place.room)}
    </Link>
  );
  if (empty)
    return (
      <>
        {chip}
        <Nothing
          title={t.nothingCounted(s.place.name)}
          sub={t.nothingCountedSub}
          onAllTime={search.get("range") === "all" ? undefined : onAllTime}
          onShowAll={onClear}
          notCounted={s.not_counted}
        />
      </>
    );

  const total = s.parts.reduce((n, p) => n + p.minor, 0);
  const bigs = [
    { label: t.costToRun, value: money(s.total_minor), sub: onPlants },
    { label: c.grown, value: money(s.grown_minor), sub: grown || null },
  ];
  return (
    <>
      {chip}
      {wide ? (
        <div className="costs-tots3">
          {[...bigs, { label: c.electricity, value: c.kwhOnly(kwhText(s.kwh)), sub: share }].map((b) => (
            <Card key={b.label} pad className="costs-card">
              <span className="cost-lab">{b.label}</span>
              <span className="cost-big">{b.value}</span>
              {b.sub && <span className="muted small">{b.sub}</span>}
            </Card>
          ))}
        </div>
      ) : (
        <>
          <Card pad className="costs-card">
            <div className="costs-tot">
              {bigs.map((b) => (
                <div key={b.label}>
                  <span className="cost-lab">{b.label}</span>
                  <span className="cost-big">{b.value}</span>
                </div>
              ))}
            </div>
            {onPlants && <p className="muted small costs-tot-sub">{onPlants}</p>}
          </Card>
          <Card pad className="costs-card">
            <p className="muted small costs-note">
              <b>{t.asUsedTitle}</b> {t.asUsed}
            </p>
          </Card>
        </>
      )}
      <div className="costs-cols">
        <div className="costs-col">
          {s.parts.length > 0 && (
            <section className="stack-tight" aria-label={c.whereItWent}>
              <div className="section-h">
                <h2>{c.whereItWent}</h2>
              </div>
              <Card pad className="costs-card costs-where">
                <div className="costs-bars">
                  {s.parts.map((p) => (
                    <div key={p.part} className="cost-row" data-testid="kind-row">
                      <div className="cost-rl">
                        <span>{c.money.parts[p.part]}</span>
                        <strong className="tabular">{money(p.minor)}</strong>
                      </div>
                      <div className="cost-bar">
                        <i style={{ width: `${total > 0 ? Math.round((p.minor / total) * 100) : 0}%` }} />
                      </div>
                    </div>
                  ))}
                </div>
              </Card>
            </section>
          )}
          {(s.electricity.length > 0 || s.not_counted.length > 0) && (
            <section className="stack-tight" aria-label={c.electricity}>
              <div className="section-h">
                <h2>{c.electricity}</h2>
                {!wide && <span className="muted small tabular">{`${c.kwhOnly(kwhText(s.kwh))} · ${share}`}</span>}
              </div>
              <Card className="costs-elec">
                {price === null && (
                  <div className="costs-elec-pad">
                    <Link to="/settings/money" className="costs-hint">
                      {c.setKwhPrice}
                      <Icon name="forward" size={18} />
                    </Link>
                  </div>
                )}
                {s.electricity.map((e) => (
                  <div key={e.equipment_id} className="cost-li">
                    <span>
                      <span className="cost-name">{e.name}</span>
                      <span className="muted small">
                        {e.also.length === 0
                          ? t.onlyThis
                          : (e.kind === "light" ? t.alsoLights : t.alsoServes)(e.also.join(", "))}
                      </span>
                    </span>
                    <strong className="tabular">{price === null ? c.kwhOnly(kwhText(e.kwh)) : money(e.minor)}</strong>
                  </div>
                ))}
                <NotCountedLines items={s.not_counted} />
              </Card>
            </section>
          )}
        </div>
        <div className="costs-col">
          {s.used.length > 0 && (
            <section className="stack-tight" aria-label={t.used}>
              <div className="section-h">
                <h2>{t.used}</h2>
              </div>
              <Card className="costs-elec">
                {s.used.map((u) => (
                  <div key={u.key} className="cost-li">
                    <span>
                      <span className="cost-name">{u.name}</span>
                      <span className="muted small">
                        {u.uses === null ? t.boughtOn(shortDay(u.bought_on!)) : t.uses(u.uses)}
                      </span>
                    </span>
                    <strong className="tabular">{money(u.minor)}</strong>
                  </div>
                ))}
              </Card>
            </section>
          )}
          <p className="muted small costs-note">{t.listedElsewhere}</p>
          <div className="costs-place">{seeRoom}</div>
        </div>
      </div>
    </>
  );
}
