import type { AreaView, Rack } from "@rhizel/shared";
import { AreaKindIcon } from "../../components/areas/AreaKindIcon";
import { Card, EmptyBox, Row } from "../../components/kit";
import { strings } from "../../strings";
import type { RoomGroups } from "./groups";

type Items = Pick<RoomGroups["loose"], "systems" | "vessels">;

function Rows({ items, racks }: { items: Items; racks: Rack[] }) {
  const rackName = (id: string | null) => racks.find((r) => r.id === id)?.name;
  return (
    <Card>
      {items.systems.map((s) => (
        <Row
          key={`system:${s.id}`}
          to={`/systems/${s.id}`}
          title={
            <>
              {s.name}
              {s.is_test && <span className="badge badge-plain node-sim">{strings.nodes.testBadge}</span>}
            </>
          }
          sub={[strings.systemTypes[s.type], strings.statuses[s.status], rackName(s.rack_id)]
            .filter(Boolean)
            .join(" · ")}
          chevron
        />
      ))}
      {items.vessels.map((v) => (
        <Row
          key={`vessel:${v.id}`}
          to={`/vessels/${v.id}`}
          title={v.name}
          sub={[
            strings.propagation.kinds[v.kind],
            strings.places.vesselCount(v.plant_count - v.display_count, v.active_batches, v.display_count),
          ].join(" · ")}
          chevron
        />
      ))}
    </Card>
  );
}

type Props = {
  groups: RoomGroups;
  racks: Rack[];
  onEditArea: (area: AreaView) => void;
};

/** A room with areas: one section per area (what stands there), then what is in no area. */
export function AreaGroups({ groups, racks, onEditArea }: Props) {
  const { loose } = groups;
  return (
    <>
      {groups.areas.map(({ area, systems, vessels }) => (
        <section key={area.id} id={`area-${area.id}`} className="stack-tight area-group" aria-label={area.name}>
          <div className="section-h">
            <span className="area-h">
              <AreaKindIcon kind={area.kind} />
              <h2>{area.name}</h2>
              <span className="muted small tabular">{strings.areas.things(systems.length + vessels.length)}</span>
            </span>
            <button type="button" className="link-button" onClick={() => onEditArea(area)}>
              {strings.areas.edit}
            </button>
          </div>
          {systems.length + vessels.length > 0 ? (
            <Rows items={{ systems, vessels }} racks={racks} />
          ) : (
            <EmptyBox text={strings.areas.emptyArea} />
          )}
        </section>
      ))}
      {loose.systems.length + loose.vessels.length > 0 && (
        <section className="stack-tight area-group" aria-label={strings.areas.notInArea}>
          <div className="section-h">
            <span className="area-h area-h-quiet">
              <AreaKindIcon kind={null} />
              <h2>{strings.areas.notInArea}</h2>
              <span className="muted small tabular">
                {strings.areas.things(loose.systems.length + loose.vessels.length)}
              </span>
            </span>
          </div>
          <Rows items={loose} racks={racks} />
        </section>
      )}
    </>
  );
}
