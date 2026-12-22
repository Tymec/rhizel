import { RANGE_PRESETS, type RangePreset, todayIn } from "@rhizel/shared";
import { useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { usePatchSettings, useSettings } from "../api/careQueries";
import { ApiRequestError } from "../api/client";
import { type CostRange, useCostSummary, useSystemCosts } from "../api/costQueries";
import { EmptyRoom, NotCountedLines, PlaceChip, PlaceGone, SystemView } from "../components/costs/PlaceCosts";
import { PurchaseSheet } from "../components/costs/PurchaseSheet";
import { namesText } from "../components/costs/purchaseDraft";
import { RangeSheet } from "../components/costs/RangeSheet";
import { detailOf, shortDay } from "../components/costs/rangeWords";
import { Icon } from "../components/icons";
import { Card, EmptyBox, Segmented, TopBar } from "../components/kit";
import { useMoreBack } from "../components/moreBack";
import { errorText, loadErrorText } from "../components/SaveForm";
import { Skeleton } from "../components/Skeleton";
import { useToast } from "../components/Toast";
import { useExtras } from "../extras";
import { formatMoney } from "../money";
import { strings } from "../strings";
import { useWide } from "../useWide";

const c = strings.costs;
const kwhText = (n: number) => new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(n);

function rangeFromParams(p: URLSearchParams): CostRange {
  const r = p.get("range");
  const preset = RANGE_PRESETS.find((x) => x === r);
  if (preset === "custom") {
    const from = p.get("from");
    const to = p.get("to");
    if (from && to) return { preset, from, to };
    return {};
  }
  return preset && preset !== "this_month" ? { preset } : {};
}

/**
 * Costs (Costs design): what was spent and grown in a range, for the whole home, one room (?room=) or one system
 * (?system=). The purchase sheet hangs off ?purchase=<id|new>.
 */
export function Costs() {
  const { costs } = useExtras();
  return costs ? <CostsPage /> : <CostsOff />;
}

/** Costs is switched off: the page says so, with one button to turn it on (R19). Nothing is fetched. */
function CostsOff() {
  const wide = useWide();
  const back = useMoreBack();
  const save = usePatchSettings();
  const toast = useToast();
  return (
    <section className="page page-narrow stack">
      {!wide && <TopBar backTo={back.backTo} backLabel={back.backLabel} title={c.title} />}
      <header className="page-head">
        <div className="page-head-main">
          <h1>{c.title}</h1>
        </div>
      </header>
      <Card className="extra-off">
        <b>{strings.extras.costsOff}</b>
        <p className="muted small">{strings.extras.costsOffSub}</p>
        <button
          type="button"
          className="button-primary"
          disabled={save.isPending}
          onClick={() => save.mutate({ extras: { costs: true } }, { onError: (err) => toast.show(errorText(err)) })}
        >
          {strings.extras.enable}
        </button>
      </Card>
    </section>
  );
}

function CostsPage() {
  const wide = useWide();
  const back = useMoreBack();
  const [params, setParams] = useSearchParams();
  const range = rangeFromParams(params);
  const preset: RangePreset = range.preset ?? "this_month";
  const systemId = params.get("system") ?? "";
  const roomId = systemId ? "" : (params.get("room") ?? "");
  const summary = useCostSummary(range, roomId, !systemId);
  const system = useSystemCosts(range, systemId);
  const query = systemId ? system : summary;
  const [picking, setPicking] = useState(false);
  const [by, setBy] = useState<"kind" | "room">("kind");
  const thisMonth = todayIn(useSettings().data?.timezone).slice(0, 7);
  // Clearing the place, or `All time` on an empty one, removes the button that did it: the keyboard's place moves
  // to the range, the control that stays, instead of falling off the page.
  const rangeRef = useRef<HTMLButtonElement>(null);
  const s = summary.data;
  const sys = systemId ? system.data : undefined;
  const shown = systemId ? sys : s;
  const kind = systemId ? "system" : "room";
  const gone = !!(systemId || roomId) && query.error instanceof ApiRequestError && query.error.status === 404;
  const place = gone ? undefined : systemId ? sys?.place : s?.place;

  const pick = (r: CostRange) => {
    setPicking(false);
    setParams(
      (p) => {
        p.delete("range");
        p.delete("from");
        p.delete("to");
        if (r.preset) p.set("range", r.preset);
        if (r.preset === "custom" && r.from && r.to) {
          p.set("from", r.from);
          p.set("to", r.to);
        }
        return p;
      },
      { replace: true },
    );
  };
  const allTime = () => {
    pick({ preset: "all" });
    rangeRef.current?.focus();
  };
  const openPurchase = (id: string) =>
    setParams((p) => {
      p.set("purchase", id);
      return p;
    });
  const clearPlace = () => {
    setParams(
      (p) => {
        p.delete("room");
        p.delete("system");
        return p;
      },
      { replace: true },
    );
    rangeRef.current?.focus();
  };
  const purchase = params.get("purchase");
  const closePurchase = () =>
    setParams(
      (p) => {
        p.delete("purchase");
        return p;
      },
      { replace: true },
    );

  const detail = shown ? detailOf(preset, shown.from, shown.to) : "";
  const pill = detail ? c.rangeTitle(c.ranges[preset], detail) : c.ranges[preset];
  const money = (n: number) => formatMoney(n, shown?.currency ?? "PLN");

  const rangeButton = (
    <button ref={rangeRef} type="button" className="range-pill" onClick={() => setPicking(true)}>
      {pill}
      <Icon name="down" size={14} />
    </button>
  );
  const addButton = wide ? (
    <button type="button" className="button-primary" onClick={() => openPurchase("new")}>
      <Icon name="plus" size={18} />
      {c.purchases.add}
    </button>
  ) : (
    <button type="button" className="square-button" aria-label={c.purchases.add} onClick={() => openPurchase("new")}>
      <Icon name="plus" size={20} />
    </button>
  );

  return (
    <section className={`page stack costs-page${query.isPlaceholderData ? " is-stale" : ""}`}>
      {!wide && (
        <TopBar
          backTo={place ? `/${kind === "system" ? "systems" : "places"}/${place.id}` : back.backTo}
          backLabel={place?.name ?? back.backLabel}
          title={c.title}
        />
      )}
      <header className="page-head">
        <div className="page-head-main">
          <h1>{c.title}</h1>
        </div>
        {wide ? (
          <div className="page-head-actions">
            {rangeButton}
            {addButton}
          </div>
        ) : (
          addButton
        )}
      </header>
      {!wide && rangeButton}
      {query.error && !gone && <p className="form-error">{loadErrorText(query.error)}</p>}
      {gone && <PlaceGone kind={kind} onShowAll={clearPlace} />}
      {!shown && !query.error && <Skeleton kind="rows" rows={4} />}
      {sys && !gone && (
        <SystemView s={sys} wide={wide} money={money} search={params} onClear={clearPlace} onAllTime={allTime} />
      )}
      {!systemId && s && !gone && (
        <>
          {s.place && <PlaceChip s={s} wide={wide} money={money} onClear={clearPlace} />}
          {s.place && pastRooms(s.from, thisMonth) && <p className="muted small costs-note">{c.place.todaysRooms}</p>}
          {s.place && nothingIn(s) ? (
            <EmptyRoom s={s} onAllTime={preset === "all" ? undefined : allTime} onShowAll={clearPlace} />
          ) : (
            <>
              <Totals s={s} wide={wide} money={money} />
              <div className="costs-cols">
                <div className="costs-col">
                  <Where s={s} by={by} onBy={setBy} money={money} />
                  <Electricity s={s} money={money} wide={wide} />
                </div>
                <Purchases s={s} wide={wide} money={money} onOpen={openPurchase} />
              </div>
              {!wide && s.place && s.place.no_room_minor > 0 && (
                <Card pad className="costs-card">
                  <p className="muted small costs-note">
                    {c.place.notInRoom(
                      preset === "this_month" ? c.place.thisMonth : c.place.inThisTime,
                      money(s.place.no_room_minor),
                    )}
                  </p>
                  <div className="costs-place">
                    <button type="button" className="link-button" onClick={clearPlace}>
                      {c.place.showAll}
                    </button>
                  </div>
                </Card>
              )}
            </>
          )}
        </>
      )}
      <RangeSheet
        key={String(picking)}
        open={picking}
        range={preset}
        from={shown?.from ?? null}
        to={shown?.to ?? ""}
        onPick={pick}
        onClose={() => setPicking(false)}
      />
      {purchase && <PurchaseSheet key={purchase} id={purchase} onClose={closePurchase} />}
    </section>
  );
}

type Sum = NonNullable<ReturnType<typeof useCostSummary>["data"]>;
type Money = (n: number) => string;

const nothingIn = (s: Sum) =>
  s.spent_minor === 0 && s.grown_minor === 0 && s.electricity.length === 0 && s.purchases.length === 0;

/** Whether a range reaches before this month, where today's rooms can differ from the rooms back then. */
const pastRooms = (from: string | null, thisMonth: string) => from === null || from.slice(0, 7) < thisMonth;

function Totals({ s, wide, money }: { s: Sum; wide: boolean; money: Money }) {
  const grown = c.grownParts(s.grown.grams, s.grown.pieces);
  const bought = c.boughtElectricity(money(s.bought_minor), money(s.electricity_minor));
  if (!wide)
    return (
      <Card pad className="costs-card">
        <div className="costs-tot">
          <div>
            <span className="cost-lab">{c.spent}</span>
            <span className="cost-big">{money(s.spent_minor)}</span>
          </div>
          <div>
            <span className="cost-lab">{c.grown}</span>
            <span className="cost-big">{money(s.grown_minor)}</span>
          </div>
        </div>
        <p className="muted small costs-tot-sub">{bought}</p>
      </Card>
    );
  return (
    <div className="costs-tots3">
      <Card pad className="costs-card">
        <span className="cost-lab">{c.spent}</span>
        <span className="cost-big">{money(s.spent_minor)}</span>
        <span className="muted small">{bought}</span>
      </Card>
      <Card pad className="costs-card">
        <span className="cost-lab">{c.grown}</span>
        <span className="cost-big">{money(s.grown_minor)}</span>
        {grown && <span className="muted small">{grown}</span>}
      </Card>
      <Card pad className="costs-card">
        <span className="cost-lab">{c.electricity}</span>
        <span className="cost-big">{c.kwhOnly(kwhText(s.kwh))}</span>
        {s.kwh_price !== null && <span className="muted small">{c.atPrice(money(Math.round(s.kwh_price * 100)))}</span>}
      </Card>
    </div>
  );
}

function Where({
  s,
  by,
  onBy,
  money,
}: {
  s: Sum;
  by: "kind" | "room";
  onBy: (b: "kind" | "room") => void;
  money: Money;
}) {
  // One room: there is nothing to split by room.
  const rows =
    by === "kind" || s.place
      ? s.by_kind.map((k) => ({ key: k.kind, name: c.kinds[k.kind], minor: k.minor }))
      : s.by_room.map((r) => ({
          key: r.room_id ?? "none",
          name: r.room_id === null ? c.noRoom : r.name,
          minor: r.minor,
        }));
  const sorted = [...rows].sort((a, b) => b.minor - a.minor);
  const total = sorted.reduce((n, r) => n + r.minor, 0);
  return (
    <section className="stack-tight" aria-label={c.whereItWent}>
      <div className="section-h">
        <h2>{c.whereItWent}</h2>
      </div>
      <Card pad className="costs-card costs-where">
        {!s.place && (
          <div className="costs-seg-wrap">
            <Segmented
              label={c.whereItWent}
              value={by}
              onChange={onBy}
              options={[
                { value: "kind", label: c.byKind },
                { value: "room", label: c.byRoom },
              ]}
            />
          </div>
        )}
        <div className="costs-bars">
          {sorted.map((r) => (
            <div key={r.key} className="cost-row" data-testid="kind-row">
              <div className="cost-rl">
                <span>{r.name}</span>
                <strong className="tabular">{money(r.minor)}</strong>
              </div>
              <div className="cost-bar">
                <i style={{ width: `${total > 0 ? Math.round((r.minor / total) * 100) : 0}%` }} />
              </div>
            </div>
          ))}
        </div>
      </Card>
    </section>
  );
}

function Electricity({ s, money, wide }: { s: Sum; money: Money; wide: boolean }) {
  const priced = s.kwh_price !== null;
  const head = priced
    ? c.kwhAt(kwhText(s.kwh), money(Math.round((s.kwh_price ?? 0) * 100)))
    : c.kwhOnly(kwhText(s.kwh));
  // Nothing to list and nothing to set up: no heading over an empty card.
  if (priced && s.electricity.length === 0 && s.not_counted.length === 0) return null;
  return (
    <section className="stack-tight" aria-label={c.electricity}>
      <div className="section-h">
        <h2>{c.electricity}</h2>
        {!wide && <span className="muted small tabular">{head}</span>}
      </div>
      <Card className="costs-elec">
        {!priced && (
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
              <span className="muted small">{c.equipmentLine(e.room ?? c.noRoom, e.watts, e.hours_per_day)}</span>
              {e.metered_days > 0 && (
                <span className="muted small">
                  {e.estimated_days > 0
                    ? strings.external.plug.month.someEstimated(e.estimated_days, e.metered_days)
                    : strings.external.plug.month.allMetered}
                </span>
              )}
            </span>
            <strong className="tabular">{priced ? money(e.minor) : c.kwhOnly(kwhText(e.kwh))}</strong>
          </div>
        ))}
        <NotCountedLines items={s.not_counted} />
      </Card>
    </section>
  );
}

type Item = Sum["purchases"][number];

/** "Monstera A, B, C · Shelf · General" or "3 seed packets": where the purchase's lines went. */
function whereText(p: Item): string {
  const w = p.where;
  return [
    namesText(w.names),
    w.packets > 0 ? c.purchases.packets(w.packets) : "",
    w.shelf > 0 ? c.purchases.whereShelf : "",
    w.equipment > 0 ? c.purchases.whereEquipment : "",
    w.general > 0 ? c.purchases.whereGeneral : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

/** The phone row's second line: "14 Nov · 6 lines · Monstera A, B, C · Shelf" (a count of packets says it alone). */
function phoneLine(p: Item): string {
  const where = whereText(p);
  const onlyPackets = p.where.packets === p.lines;
  const parts = [p.lines > 1 && !onlyPackets ? c.purchases.lines(p.lines) : "", where || p.summary].filter(Boolean);
  return c.purchases.listLine(shortDay(p.bought_on), parts.join(" · "));
}

/** A purchase's amount: on a room's Costs its part, "of" the whole when that is more. */
function Amount({ p, money, bold }: { p: Item; money: Money; bold?: boolean }) {
  const part = p.part_minor ?? p.total_minor;
  const Tag = bold ? "strong" : "span";
  return (
    <span className="cost-amount">
      <Tag className="tabular">{money(part)}</Tag>
      {part !== p.total_minor && <span className="muted small tabular">{c.place.ofWhole(money(p.total_minor))}</span>}
    </span>
  );
}

function Purchases({ s, wide, money, onOpen }: { s: Sum; wide: boolean; money: Money; onOpen: (id: string) => void }) {
  return (
    <section className="stack-tight" aria-label={c.purchases.title}>
      <div className="section-h">
        <h2>{c.purchases.title}</h2>
      </div>
      {s.purchases.length === 0 ? (
        <EmptyBox icon="costs" text={c.nothingBought} />
      ) : (
        <Card className="costs-purchases">
          {wide && (
            <div className="cost-prow cost-phead" aria-hidden="true">
              <span>{c.purchaseHead.day}</span>
              <span>{c.purchaseHead.shop}</span>
              <span>{c.purchaseHead.what}</span>
              <span>{c.purchaseHead.amount}</span>
            </div>
          )}
          {s.purchases.map((p) =>
            wide ? (
              <button key={p.id} type="button" className="cost-prow" onClick={() => onOpen(p.id)}>
                <span className="tabular">{shortDay(p.bought_on)}</span>
                <span>
                  {p.shop ?? ""}
                  {p.has_receipt && <span className="muted small"> {c.purchases.withReceipt}</span>}
                </span>
                <span className="cost-pwhat">
                  <span>{p.summary}</span>
                  {whereText(p) && <span className="muted small">{whereText(p)}</span>}
                </span>
                <Amount p={p} money={money} bold />
              </button>
            ) : (
              <button key={p.id} type="button" className="kit-row" onClick={() => onOpen(p.id)}>
                <span className="kit-row-main">
                  <span className="kit-row-title ellipsis">
                    {p.shop ?? c.purchases.one}
                    {p.has_receipt && (
                      <span className="cost-clip" role="img" aria-label={c.purchases.receipt}>
                        <Icon name="clip" size={14} />
                      </span>
                    )}
                  </span>
                  <span className="kit-row-sub ellipsis">{phoneLine(p)}</span>
                </span>
                <span className="kit-row-side">
                  <Amount p={p} money={money} />
                </span>
                <Icon name="forward" size={16} />
              </button>
            ),
          )}
        </Card>
      )}
    </section>
  );
}
