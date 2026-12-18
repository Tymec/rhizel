import type { AreaView, Rack } from "@rhizel/shared";
import { AreaKindIcon } from "../../components/areas/AreaKindIcon";
import { ValueChips } from "../../components/external/ValueChips";
import { HeatedBadge } from "../../components/HeatedBadge";
import { Card, EmptyBox, Row } from "../../components/kit";
import { useLogLight } from "../../components/light/useLogLight";
import { strings } from "../../strings";
import type { RoomGroups } from "./groups";

type Items = Pick<RoomGroups["loose"], "systems" | "vessels">;

/** The picking state of select mode: the ticked things as "system:<id>" / "vessel:<id>". */
export type Selection = {
  selected: ReadonlySet<string>;
  toggle: (key: string) => void;
  /** Ticks all of these (a group's "Select all"). */
  add: (keys: string[]) => void;
};

const itemKey = (type: "system" | "vessel", id: string) => `${type}:${id}`;
const keysOf = (items: Items) => [
  ...items.systems.map((s) => itemKey("system", s.id)),
  ...items.vessels.map((v) => itemKey("vessel", v.id)),
];

/** A row while picking: a real checkbox named after the thing, no link and no chevron. */
function SelectRow({
  name,
  sub,
  checked,
  onToggle,
}: {
  name: string;
  sub: string;
  checked: boolean;
  onToggle: () => void;
}) {
  return (
    <label className="kit-row select-row">
      <input type="checkbox" aria-label={name} checked={checked} onChange={onToggle} />
      <span className="kit-row-main">
        <span className="kit-row-title ellipsis">{name}</span>
        <span className="kit-row-sub ellipsis">{sub}</span>
      </span>
    </label>
  );
}

function Rows({ items, racks, selection }: { items: Items; racks: Rack[]; selection?: Selection }) {
  const rackName = (id: string | null) => racks.find((r) => r.id === id)?.name;
  const systemSub = (s: Items["systems"][number]) =>
    [strings.systemTypes[s.type], strings.statuses[s.status], rackName(s.rack_id)].filter(Boolean).join(" · ");
  const vesselSub = (v: Items["vessels"][number]) =>
    [
      strings.propagation.kinds[v.kind],
      strings.places.vesselCount(v.plant_count - v.display_count, v.active_batches, v.display_count),
    ].join(" · ");
  return (
    <Card>
      {items.systems.map((s) =>
        selection ? (
          <SelectRow
            key={itemKey("system", s.id)}
            name={s.name}
            sub={systemSub(s)}
            checked={selection.selected.has(itemKey("system", s.id))}
            onToggle={() => selection.toggle(itemKey("system", s.id))}
          />
        ) : (
          <Row
            key={itemKey("system", s.id)}
            to={`/systems/${s.id}`}
            title={
              <>
                {s.name}
                {s.is_test && <span className="badge badge-plain node-sim">{strings.nodes.testBadge}</span>}
              </>
            }
            sub={systemSub(s)}
            badges={<HeatedBadge heated={s.heated} />}
            chevron
          />
        ),
      )}
      {items.vessels.map((v) =>
        selection ? (
          <SelectRow
            key={itemKey("vessel", v.id)}
            name={v.name}
            sub={vesselSub(v)}
            checked={selection.selected.has(itemKey("vessel", v.id))}
            onToggle={() => selection.toggle(itemKey("vessel", v.id))}
          />
        ) : (
          <Row
            key={itemKey("vessel", v.id)}
            to={`/vessels/${v.id}`}
            title={v.name}
            sub={vesselSub(v)}
            badges={<HeatedBadge heated={v.heated} />}
            chevron
          />
        ),
      )}
    </Card>
  );
}

function SelectAll({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" className="link-button" onClick={onClick}>
      {strings.areas.selectAll}
    </button>
  );
}

type Props = {
  groups: RoomGroups;
  racks: Rack[];
  onEditArea: (area: AreaView) => void;
  /** Given: select mode. Rows become checkboxes and each heading offers Select all instead of Edit. */
  selection?: Selection;
};

/** A room with areas: one section per area (what stands there), then what is in no area. */
export function AreaGroups({ groups, racks, onEditArea, selection }: Props) {
  const { loose } = groups;
  const lightLog = useLogLight();
  return (
    <>
      {lightLog.sheet}
      {groups.areas.map(({ area, systems, vessels }) => (
        <section key={area.id} id={`area-${area.id}`} className="stack-tight area-group" aria-label={area.name}>
          <div className="section-h">
            <span className="area-h">
              <AreaKindIcon kind={area.kind} />
              <h2>{area.name}</h2>
              <span className="muted small tabular">{strings.areas.things(systems.length + vessels.length)}</span>
              <ValueChips type="area" id={area.id} name={area.name} className="area-h-chips" />
            </span>
            {selection ? (
              systems.length + vessels.length > 0 && (
                <SelectAll onClick={() => selection.add(keysOf({ systems, vessels }))} />
              )
            ) : (
              <span className="area-acts">
                <button
                  type="button"
                  className="link-button"
                  onClick={() => lightLog.log({ thing: { type: "area", id: area.id, name: area.name } })}
                >
                  {strings.light.log}
                </button>
                <button type="button" className="link-button" onClick={() => onEditArea(area)}>
                  {strings.areas.edit}
                </button>
              </span>
            )}
          </div>
          {systems.length + vessels.length > 0 ? (
            <Rows items={{ systems, vessels }} racks={racks} selection={selection} />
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
            {selection && <SelectAll onClick={() => selection.add(keysOf(loose))} />}
          </div>
          <Rows items={loose} racks={racks} selection={selection} />
        </section>
      )}
    </>
  );
}
