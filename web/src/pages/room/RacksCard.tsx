import type { Rack, SystemView } from "@rhizel/shared";
import { Card, Row } from "../../components/kit";
import { strings } from "../../strings";

/** A room's racks as plain rows (a rack has no page of its own): its name and how many systems stand on it. */
export function RackRows({ racks, systems }: { racks: Rack[]; systems: SystemView[] }) {
  return (
    <Card>
      {racks.map((r) => (
        <Row
          key={r.id}
          title={r.name}
          sub={strings.places.systemsCount(systems.filter((s) => s.rack_id === r.id).length)}
        />
      ))}
    </Card>
  );
}

/** The right-hand "Racks" section on a wide room page with areas. Nothing when the room has no racks. */
export function RacksSection({ racks, systems }: { racks: Rack[]; systems: SystemView[] }) {
  if (racks.length === 0) return null;
  return (
    <section className="stack-tight" aria-label={strings.roomPage.racks}>
      <div className="section-h">
        <h2>{strings.roomPage.racks}</h2>
      </div>
      <RackRows racks={racks} systems={systems} />
    </section>
  );
}
