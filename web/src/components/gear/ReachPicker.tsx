import { useId, useState } from "react";
import { strings } from "../../strings";
import { AreaKindIcon } from "../areas/AreaKindIcon";
import { Segmented } from "../kit";
import { coveredKeys, type RoomThings, reachKey, type Thing } from "./reach";

const S = strings.gear.equipment;

type Props = {
  /** The field's name and the whole-room note, where they aren't about reaching (a camera looks). */
  label?: string;
  wholeNote?: string;
  roomName: string;
  things: RoomThings;
  wholeRoom: boolean;
  serves: string[];
  /** Names of what it reaches now, for picks the room no longer offers. */
  currentNames: Record<string, string>;
  /** Opened from a system or vessel: the singles fold starts open. */
  fromThing: boolean;
  onWholeRoom: (whole: boolean) => void;
  onServes: (serves: string[]) => void;
};

function PickRow({
  label,
  sub,
  checked,
  disabled,
  indent,
  lead,
  onChange,
}: {
  label: string;
  sub?: string;
  checked: boolean;
  disabled?: boolean;
  indent?: boolean;
  lead?: React.ReactNode;
  onChange: (on: boolean) => void;
}) {
  const id = useId();
  return (
    <label className={`reach-row${indent ? " reach-indent" : ""}`}>
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        aria-labelledby={`${id}-n`}
        aria-describedby={sub ? `${id}-s` : undefined}
        onChange={(e) => onChange(e.target.checked)}
      />
      {lead}
      <span className="reach-row-text">
        <span id={`${id}-n`}>{label}</span>
        {sub && (
          <small id={`${id}-s`} className="muted">
            {sub}
          </small>
        )}
      </span>
    </label>
  );
}

/** What a device reaches: the whole room, or picked places (areas first, single pots and trays under a fold). */
export function ReachPicker({
  label = S.reachField,
  wholeNote,
  roomName,
  things,
  wholeRoom,
  serves,
  currentNames,
  fromThing,
  onWholeRoom,
  onServes,
}: Props) {
  const covered = coveredKeys({ wholeRoom, serves }, things);
  const toggle = (k: string, on: boolean) => onServes(on ? [...serves, k] : serves.filter((x) => x !== k));
  const hasAreas = things.areas.length > 0;
  const pickablePlants = things.plants.filter((p) => p.parent?.startsWith("vessel:"));
  const offered = new Set([
    ...things.areas.map((a) => reachKey("area", a.id)),
    ...things.systems.map((t) => t.key),
    ...things.vessels.map((t) => t.key),
    ...pickablePlants.map((t) => t.key),
  ]);
  // Whatever it reaches now stays on the list, so saving never quietly drops it.
  const stale = serves.filter((k) => !offered.has(k));
  const singles = serves.filter((k) => !k.startsWith("area:")).length;
  const [openSingles] = useState(() => fromThing || singles > 0);

  const thingRow = (t: Thing, indent = false) => (
    <PickRow
      key={t.key}
      label={t.name}
      indent={indent}
      checked={serves.includes(t.key) || covered.has(t.key)}
      disabled={covered.has(t.key)}
      onChange={(on) => toggle(t.key, on)}
    />
  );
  /** A system or vessel, then (indented) the plants in it that can be picked. */
  const withPlants = (t: Thing) => [
    thingRow(t),
    ...pickablePlants.filter((p) => p.parent === t.key).map((p) => thingRow(p, true)),
  ];
  const inArea = (areaId: string | null) =>
    [...things.systems, ...things.vessels].filter((t) => t.areaId === areaId).flatMap(withPlants);
  const empty = !hasAreas && things.systems.length + things.vessels.length === 0;

  return (
    <div className="field reach">
      <span className="field-label">{label}</span>
      <Segmented
        label={label}
        value={wholeRoom ? "whole" : "picked"}
        options={[
          { value: "whole", label: S.reachWhole },
          { value: "picked", label: S.reachPicked },
        ]}
        onChange={(v) => onWholeRoom(v === "whole")}
      />
      {wholeRoom ? (
        <p className="muted small">{wholeNote ?? S.wholeRoomNote(roomName)}</p>
      ) : (
        <>
          {empty && stale.length === 0 && <p className="muted small">{S.servesNone}</p>}
          {(hasAreas || !empty || stale.length > 0) && (
            <div className="reach-card" role="group" aria-label={S.reachPicked}>
              {things.areas.map((a) => (
                <PickRow
                  key={a.id}
                  label={a.name}
                  sub={strings.areas.follows(a.systems + a.vessels)}
                  lead={<AreaKindIcon kind={a.kind} size={20} />}
                  checked={serves.includes(reachKey("area", a.id))}
                  onChange={(on) => toggle(reachKey("area", a.id), on)}
                />
              ))}
              {hasAreas ? (
                <details className="gear-fold reach-singles" open={openSingles}>
                  <summary>
                    <span>{S.singles}</span>
                    <small className="muted">{S.singlesCount(singles)}</small>
                  </summary>
                  {things.areas.map((a) => {
                    const rows = inArea(a.id);
                    if (rows.length === 0) return null;
                    const on = serves.includes(reachKey("area", a.id));
                    return (
                      <div key={a.id} className="reach-group-body">
                        <p className="reach-group">{on ? S.throughArea(a.name) : a.name}</p>
                        {rows}
                      </div>
                    );
                  })}
                  {inArea(null).length > 0 && (
                    <div className="reach-group-body">
                      <p className="reach-group">{strings.areas.notInArea}</p>
                      {inArea(null)}
                    </div>
                  )}
                </details>
              ) : (
                inArea(null)
              )}
              {stale.length > 0 && (
                <div className="reach-group-body">
                  <p className="reach-group">{S.noLongerHere}</p>
                  {stale.map((k) => (
                    <PickRow key={k} label={currentNames[k] ?? k} checked onChange={(on) => toggle(k, on)} />
                  ))}
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
