import type { EquipmentView } from "@rhizel/shared";
import { useState } from "react";
import { useScopeMoney } from "../../api/costQueries";
import { useEquipment } from "../../api/gearQueries";
import { useExtras } from "../../extras";
import { readingAgo } from "../../lightLine";
import { formatMoney, useShownCurrency } from "../../money";
import { strings } from "../../strings";
import { Icon } from "../icons";
import { Card, Row } from "../kit";
import { EquipmentLead } from "./EquipmentLead";
import { EquipmentSheet } from "./EquipmentSheet";
import { stateParts } from "./gearState";
import { reachText } from "./reach";

const S = strings.gear.equipment;

type Props = { locationId: string; roomName?: string };

/** The watts it counts now ("≈ 40 W" when a level or a measure makes that differ from the typed ones), and the hours. */
const powerText = (e: EquipmentView) => {
  if (e.kind === "tool") return "";
  if (e.power !== "fixed") return S.noPower;
  const shown =
    e.used_watts !== null && e.used_watts !== e.watts
      ? S.usedWatts(e.used_watts)
      : e.watts !== null
        ? S.watts(e.watts)
        : null;
  if (shown === null) return S.noPower;
  return [shown, e.hours_per_day !== null && S.hours(e.hours_per_day)].filter(Boolean).join(" · ");
};

/** What is set on it ("20 % · 06:00–22:00", "Set 27 °C · 25.5 °C 2 h ago"), in the row's sub-line. */
const stateText = (e: EquipmentView) =>
  [
    ...stateParts(e),
    e.kind === "heater" && e.latest_probe ? S.probe(e.latest_probe.value, readingAgo(e.latest_probe.time)) : null,
  ].filter(Boolean) as string[];

const M = strings.costs.money;

/**
 * One piece of equipment on the room's card: kind, power and what it reaches ("Light · 45 W · 16 h/day · Grow shelf
 * · 1 beside"), and this month's electricity on the side when it cost something (board PcSystem).
 */
function Line({
  e,
  month,
  dim,
}: {
  e: EquipmentView;
  /** This month's electricity on this card, formatted. */
  month?: string;
  /** Something that has stopped being used. */
  dim?: boolean;
}) {
  const to = `/equipment/${e.id}`;
  // A camera that isn't answering says so quietly: no alert, no notification.
  const noPicture =
    e.camera && e.camera.state !== "ok" && e.camera.state !== "waiting" ? (
      <span className="badge badge-plain">{strings.cameras.noPicture}</span>
    ) : undefined;
  const state = stateText(e);
  const rack = e.rack_name ? S.onRack(e.rack_name) : null;
  const lead = <EquipmentLead kind={e.kind} name={e.name} photoUrl={e.photo_thumb} />;
  if (month) {
    const sub = [strings.gear.kinds[e.kind], powerText(e), ...state, e.kind === "tool" ? null : reachText(e), rack]
      .filter(Boolean)
      .join(" · ");
    return (
      <Row
        to={to}
        lead={lead}
        title={e.name}
        sub={sub}
        badges={noPicture}
        side={M.thisMonthSuffix(month)}
        chevron
        dim={dim}
      />
    );
  }
  const sub = [strings.gear.kinds[e.kind], ...state, e.kind === "tool" ? null : reachText(e), rack]
    .filter(Boolean)
    .join(" · ");
  const side = powerText(e) || undefined;
  return <Row to={to} lead={lead} title={e.name} sub={sub} badges={noPicture} side={side} chevron dim={dim} />;
}

/** Equipment on a room: everything in it, with a total. */
export function EquipmentCard(props: Props) {
  return <Gear {...props} framed />;
}

/**
 * The room's equipment without the section and card around it, for a fold body (the phone's "About this room"):
 * active rows, the stopped ones dimmed under a label, then the Add link.
 */
export function EquipmentList({ locationId, roomName }: { locationId: string; roomName?: string }) {
  return <Gear locationId={locationId} roomName={roomName} framed={false} />;
}

function Gear(props: Props & { framed: boolean }) {
  const { locationId, roomName, framed } = props;
  const list = useEquipment({ location_id: locationId, include_retired: true });
  // This month's electricity per equipment on this card (the money card's query, cached once).
  const { costs } = useExtras();
  const money = useScopeMoney({ type: "room", id: locationId }, costs);
  const currency = useShownCurrency();
  const monthOf = (id: string) => {
    const minor = money.data?.equipment.find((x) => x.equipment_id === id)?.minor;
    return minor ? formatMoney(minor, currency) : undefined;
  };
  // Adding opens the sheet; editing is on the equipment's own page.
  const [sheetOpen, setSheetOpen] = useState(false);
  const openSheet = () => setSheetOpen(true);
  if (list.isPending) return <span className="skel skel-gear" aria-hidden="true" />;
  if (!list.data) return null;
  const active = list.data.filter((e) => e.status === "active");
  const stopped = list.data.filter((e) => e.status === "retired");
  const powered = active.filter((e) => e.power === "fixed" && e.kind !== "tool");
  // What the estimate uses now (a dimmed or measured lamp counts its used watts), rounded for the total.
  const watts = Math.round(powered.reduce((sum, e) => sum + (e.used_watts ?? e.watts ?? 0), 0));
  const sheet = (
    <EquipmentSheet open={sheetOpen} onClose={() => setSheetOpen(false)} locationId={locationId} roomName={roomName} />
  );
  if (!framed)
    return (
      <div className="room-fold-list">
        {active.length === 0 && <p className="muted small gear-pad">{S.none}</p>}
        {active.map((e) => (
          <Line key={e.id} e={e} month={monthOf(e.id)} />
        ))}
        {stopped.length > 0 && (
          <>
            <p className="room-fold-label">{strings.roomPage.stopped(stopped.length)}</p>
            {stopped.map((e) => (
              <Line key={e.id} e={e} dim />
            ))}
          </>
        )}
        <div className="room-fold-foot">
          <button type="button" className="link-button settings-add" onClick={openSheet}>
            <Icon name="plus" size={16} />
            {S.add}
          </button>
        </div>
        {sheet}
      </div>
    );
  return (
    <section className="stack-tight" aria-label={S.card}>
      <div className="section-h">
        <span className="area-h area-h-wrap">
          <h2>{S.card}</h2>
          {powered.length > 0 && <span className="muted small tabular">{S.total(powered.length, watts)}</span>}
        </span>
        <button type="button" className="link-button settings-add" onClick={openSheet}>
          <Icon name="plus" size={16} />
          {S.add}
        </button>
      </div>
      <Card>
        {active.length === 0 && <p className="muted small gear-pad">{S.none}</p>}
        {active.map((e) => (
          <Line key={e.id} e={e} month={monthOf(e.id)} />
        ))}
      </Card>
      {stopped.length > 0 && (
        <details className="gear-stopped">
          <summary>
            <span>{S.stopped(stopped.length)}</span>
            <Icon name="down" size={16} />
          </summary>
          <div className="gear-stopped-body">
            {stopped.map((e) => (
              <Line key={e.id} e={e} />
            ))}
          </div>
        </details>
      )}
      {sheet}
    </section>
  );
}
