import type { Rack, SystemView } from "@rhizel/shared";
import type { ReactNode } from "react";
import { useScopeMoney } from "../../api/costQueries";
import { useEquipment } from "../../api/gearQueries";
import { MoneyCard } from "../../components/costs/MoneyCard";
import { EquipmentList } from "../../components/gear/EquipmentCard";
import { Icon } from "../../components/icons";
import { useExtras } from "../../extras";
import { formatMoney, useCurrency } from "../../money";
import { strings } from "../../strings";
import { RackRows } from "./RacksCard";

function Fold({ label, meta, children }: { label: string; meta?: ReactNode; children: ReactNode }) {
  return (
    <details className="room-fold">
      <summary>
        <span>{label}</span>
        <span className="room-fold-end">
          {meta !== undefined && <span className="muted small tabular">{meta}</span>}
          <Icon name="down" size={16} />
        </span>
      </summary>
      <div className="room-fold-body">{children}</div>
    </details>
  );
}

type Props = { locationId: string; roomName: string; racks: Rack[]; systems: SystemView[] };

/**
 * The end of a phone room page that has areas: Equipment, Money and Racks, each folded to one row so the areas
 * stay the page. Money and Racks are left out while they have nothing to show.
 */
export function RoomFolds({ locationId, roomName, racks, systems }: Props) {
  const equipment = useEquipment({ location_id: locationId, include_retired: true });
  const { costs } = useExtras();
  const money = useScopeMoney({ type: "room", id: locationId }, costs);
  const currency = useCurrency();
  const powered = (equipment.data ?? []).filter((e) => e.status === "active" && e.power === "fixed");
  const watts = powered.reduce((sum, e) => sum + (e.watts ?? 0), 0);
  const m = money.data;
  const hasMoney = Boolean(costs && m && (m.lifetime_minor > 0 || m.gave_back_minor > 0));
  return (
    <section className="stack-tight" aria-label={strings.roomPage.about}>
      <p className="room-fold-label">{strings.roomPage.about}</p>
      <Fold
        label={strings.roomPage.equipment}
        meta={powered.length > 0 ? strings.gear.equipment.total(powered.length, watts) : undefined}
      >
        <EquipmentList locationId={locationId} roomName={roomName} />
      </Fold>
      {m && hasMoney && (
        <Fold label={strings.roomPage.money} meta={strings.roomPage.moneyMonth(formatMoney(m.month_minor, currency))}>
          <MoneyCard variant="place" scope={{ type: "room", id: locationId }} bare />
        </Fold>
      )}
      {racks.length > 0 && (
        <Fold label={strings.roomPage.racks} meta={racks.length}>
          <RackRows racks={racks} systems={systems} framed={false} />
        </Fold>
      )}
    </section>
  );
}
