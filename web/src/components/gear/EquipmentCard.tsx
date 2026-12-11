import type { EquipmentView, ServeTarget } from "@rhizel/shared";
import { useState } from "react";
import { useScopeMoney } from "../../api/costQueries";
import { useEquipment } from "../../api/gearQueries";
import { formatMoney, useShownCurrency } from "../../money";
import { strings } from "../../strings";
import { Icon } from "../icons";
import { Card, Row } from "../kit";
import { EquipmentSheet } from "./EquipmentSheet";

const S = strings.gear.equipment;

type Props = { locationId: string; roomName?: string } & (
  | { variant: "room" }
  | { variant: "scope"; scope: { type: Exclude<ServeTarget, "plant">; id: string }; retired?: boolean }
);

const powerText = (e: EquipmentView) =>
  e.power === "fixed" && e.watts !== null
    ? [S.watts(e.watts), e.hours_per_day !== null && S.hours(e.hours_per_day)].filter(Boolean).join(" · ")
    : S.noPower;

const M = strings.costs.money;

/**
 * One piece of equipment. With this month's electricity for the card (board PcSystem): "45 W · 16 h/day · shared
 * with DWC tote B" and "10,30 zł this month" on the side; without, its kind and where, and the power on the side.
 */
function Line({
  e,
  scope,
  month,
  dim,
  onOpen,
}: {
  e: EquipmentView;
  scope?: { type: ServeTarget; id: string };
  /** This month's electricity on this card, formatted. */
  month?: string;
  /** Something that has stopped being used. */
  dim?: boolean;
  onOpen?: () => void;
}) {
  const others = e.serves.filter((s) => !(scope && s.type === scope.type && s.id === scope.id)).map((s) => s.name);
  const where = scope
    ? others.length > 0
      ? M.sharedWith(others)
      : null
    : e.serves.length > 0
      ? S.serves(others)
      : S.wholeRoom;
  const rack = !scope && e.rack_name ? S.onRack(e.rack_name) : null;
  if (month) {
    const sub = [scope ? null : strings.gear.kinds[e.kind], powerText(e), where, rack].filter(Boolean).join(" · ");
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
  const sub = [strings.gear.kinds[e.kind], where, rack].filter(Boolean).join(" · ");
  return <Row onClick={onOpen} title={e.name} sub={sub} side={powerText(e)} chevron={Boolean(onOpen)} dim={dim} />;
}

/** Equipment on a room (everything in it, with a total), or on a system or vessel (what serves it). */
export function EquipmentCard(props: Props) {
  return <Gear {...props} framed />;
}

/**
 * The room's equipment without the section and card around it, for a fold body (the phone's "About this room"):
 * active rows, the stopped ones dimmed under a label, then the Add link.
 */
export function EquipmentList({ locationId, roomName }: { locationId: string; roomName?: string }) {
  return <Gear variant="room" locationId={locationId} roomName={roomName} framed={false} />;
}

function Gear(props: Props & { framed: boolean }) {
  const { locationId, roomName, framed } = props;
  const scope = props.variant === "scope" ? props.scope : undefined;
  const readOnly = props.variant === "scope" && props.retired === true;
  const list = useEquipment(
    scope ? { target_type: scope.type, target_id: scope.id } : { location_id: locationId, include_retired: true },
  );
  // This month's electricity per equipment on this card (the money card's query, cached once).
  const money = useScopeMoney(scope ?? { type: "room", id: locationId });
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
  if (readOnly && active.length === 0) return null;
  const powered = active.filter((e) => e.power === "fixed");
  const watts = powered.reduce((sum, e) => sum + (e.watts ?? 0), 0);
  const open = (e: EquipmentView) => (readOnly ? undefined : () => openSheet(e));
  const sheet = (
    <EquipmentSheet
      open={sheetOpen}
      onClose={() => setSheetOpen(false)}
      locationId={locationId}
      roomName={roomName}
      equipment={editing}
      preServe={scope}
    />
  );
  if (!framed)
    return (
      <div className="room-fold-list">
        {active.length === 0 && <p className="muted small gear-pad">{S.none}</p>}
        {active.map((e) => (
          <Line key={e.id} e={e} month={monthOf(e.id)} onOpen={open(e)} />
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
        <h2>
          {S.card}
          {scope && <span className="muted small"> {M.serving}</span>}
        </h2>
        <div className="gear-head-end">
          {!scope && powered.length > 0 && (
            <span className="muted small tabular">{S.total(powered.length, watts)}</span>
          )}
          {!readOnly && (
            <button type="button" className="link-button settings-add" onClick={() => openSheet()}>
              <Icon name="plus" size={16} />
              {S.add}
            </button>
          )}
        </div>
      </div>
      <Card>
        {active.length === 0 && <p className="muted small gear-pad">{S.none}</p>}
        {active.map((e) => (
          <Line key={e.id} e={e} scope={scope} month={monthOf(e.id)} onOpen={open(e)} />
        ))}
      </Card>
      {!scope && stopped.length > 0 && (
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
