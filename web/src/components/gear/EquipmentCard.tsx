import type { EquipmentView } from "@rhizel/shared";
import { useState } from "react";
import { useScopeMoney } from "../../api/costQueries";
import { useEquipment } from "../../api/gearQueries";
import { useExtras } from "../../extras";
import { formatMoney, useShownCurrency } from "../../money";
import { strings } from "../../strings";
import { Icon } from "../icons";
import { Card, Row } from "../kit";
import { EquipmentSheet } from "./EquipmentSheet";
import { reachText } from "./reach";

const S = strings.gear.equipment;

type Props = { locationId: string; roomName?: string };

const powerText = (e: EquipmentView) =>
  e.power === "fixed" && e.watts !== null
    ? [S.watts(e.watts), e.hours_per_day !== null && S.hours(e.hours_per_day)].filter(Boolean).join(" · ")
    : S.noPower;

const M = strings.costs.money;

/**
 * One piece of equipment on the room's card: kind, power and what it reaches ("Light · 45 W · 16 h/day · Grow shelf
 * · 1 beside"), and this month's electricity on the side when it cost something (board PcSystem).
 */
function Line({
  e,
  month,
  dim,
  onOpen,
}: {
  e: EquipmentView;
  /** This month's electricity on this card, formatted. */
  month?: string;
  /** Something that has stopped being used. */
  dim?: boolean;
  onOpen?: () => void;
}) {
  const rack = e.rack_name ? S.onRack(e.rack_name) : null;
  if (month) {
    const sub = [strings.gear.kinds[e.kind], powerText(e), reachText(e), rack].filter(Boolean).join(" · ");
    return (
      <Row
        onClick={onOpen}
        title={e.name}
        sub={sub}
        side={M.thisMonthSuffix(month)}
        chevron={Boolean(onOpen)}
        dim={dim}
      />
    );
  }
  const sub = [strings.gear.kinds[e.kind], reachText(e), rack].filter(Boolean).join(" · ");
  return <Row onClick={onOpen} title={e.name} sub={sub} side={powerText(e)} chevron={Boolean(onOpen)} dim={dim} />;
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
  // The thing being edited stays until the sheet has closed, so its title doesn't flip while it slides away.
  const [sheetOpen, setSheetOpen] = useState(false);
  const [editing, setEditing] = useState<EquipmentView | undefined>();
  const openSheet = (e?: EquipmentView) => {
    setEditing(e);
    setSheetOpen(true);
  };
  if (list.isPending) return <span className="skel skel-gear" aria-hidden="true" />;
  if (!list.data) return null;
  const active = list.data.filter((e) => e.status === "active");
  const stopped = list.data.filter((e) => e.status === "retired");
  const powered = active.filter((e) => e.power === "fixed");
  const watts = powered.reduce((sum, e) => sum + (e.watts ?? 0), 0);
  const sheet = (
    <EquipmentSheet
      open={sheetOpen}
      onClose={() => setSheetOpen(false)}
      locationId={locationId}
      roomName={roomName}
      equipment={editing}
    />
  );
  if (!framed)
    return (
      <div className="room-fold-list">
        {active.length === 0 && <p className="muted small gear-pad">{S.none}</p>}
        {active.map((e) => (
          <Line key={e.id} e={e} month={monthOf(e.id)} onOpen={() => openSheet(e)} />
        ))}
        {stopped.length > 0 && (
          <>
            <p className="room-fold-label">{strings.roomPage.stopped(stopped.length)}</p>
            {stopped.map((e) => (
              <Line key={e.id} e={e} dim onOpen={() => openSheet(e)} />
            ))}
          </>
        )}
        <div className="room-fold-foot">
          <button type="button" className="link-button settings-add" onClick={() => openSheet()}>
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
        <button type="button" className="link-button settings-add" onClick={() => openSheet()}>
          <Icon name="plus" size={16} />
          {S.add}
        </button>
      </div>
      <Card>
        {active.length === 0 && <p className="muted small gear-pad">{S.none}</p>}
        {active.map((e) => (
          <Line key={e.id} e={e} month={monthOf(e.id)} onOpen={() => openSheet(e)} />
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
              <Line key={e.id} e={e} onOpen={() => openSheet(e)} />
            ))}
          </div>
        </details>
      )}
      {sheet}
    </section>
  );
}
