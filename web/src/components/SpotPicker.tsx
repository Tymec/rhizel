import type { PlacementTarget } from "@hydrocore/shared";
import { useMemo, useState } from "react";
import { useLocations, usePlants, useSpeciesIcons, useSystems, useVessels } from "../api/queries";
import { strings } from "../strings";
import { Icon, PlantGlyph } from "./icons";
import { buildPicker, type Container, locate, type PickerRoom } from "./spotPicker";

type Props = {
  value: PlacementTarget | null;
  onChange: (t: PlacementTarget | null) => void;
  /** Where the plant is now: ringed as "Here now". */
  current?: PlacementTarget | null;
  /** Grid sites promised to others in this flow (site id → name). */
  reserved?: Record<string, string>;
  /** Optional heading over the picker (the Graduate wizard names each seedling). */
  label?: string;
};

const NONE = "none";

/** Radio-group keyboard pattern: arrow keys move focus between the group's enabled radios (one Tab stop per group). */
function roveRadios(e: React.KeyboardEvent<HTMLElement>) {
  const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
  if (!step) return;
  const radios = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]:not(:disabled)')];
  const at = radios.indexOf(document.activeElement as HTMLButtonElement);
  if (at < 0) return;
  e.preventDefault();
  radios[(at + step + radios.length) % radios.length]?.focus();
}

/** Load the picker's rooms from the cached lists. */
export function usePickerRooms(
  current: PlacementTarget | null,
  reserved?: Record<string, string>,
): PickerRoom[] | undefined {
  const locations = useLocations();
  const systems = useSystems();
  const vessels = useVessels();
  const plants = usePlants();
  const iconOf = useSpeciesIcons();
  // Callers often build `reserved` fresh each render; key the memo on its contents.
  const reservedKey = JSON.stringify(reserved ?? {});
  // biome-ignore lint/correctness/useExhaustiveDependencies: reservedKey stands in for reserved
  return useMemo(
    () =>
      locations.data && systems.data && vessels.data && plants.data
        ? buildPicker({
            locations: locations.data,
            systems: systems.data,
            vessels: vessels.data,
            plants: plants.data,
            iconOf,
            current,
            reserved,
          })
        : undefined,
    [locations.data, systems.data, vessels.data, plants.data, iconOf, current, reservedKey],
  );
}

/** Room chips → system/vessel cards → a big lid map (UI design §11.7). */
export function SpotPicker({ value, onChange, current = null, reserved, label }: Props) {
  const rooms = usePickerRooms(current, reserved);
  const [roomId, setRoomId] = useState<string | null>(null);
  const [containerId, setContainerId] = useState<string | null>(null);

  if (!rooms) return <div className="skel skel-card" aria-hidden="true" />;
  if (rooms.length === 0) return <p className="muted">{strings.picker.noRooms}</p>;

  // Opening state: the room and container of the value (or of where the plant is now); "Not placed" when neither.
  const at = locate(rooms, value ?? current);
  // A remembered room that no longer exists (deleted, or a pending room that got its real id) falls back to the value's room.
  const known = roomId === NONE || rooms.some((r) => r.id === roomId) ? roomId : null;
  const roomSel = known ?? at?.room.id ?? NONE;
  const room = rooms.find((r) => r.id === roomSel);
  // Only a card the user tapped, or the one holding the value, counts as chosen: a highlighted card always means "this is where it goes".
  const container =
    room?.containers.find((c) => c.id === containerId) ?? (at?.room.id === room?.id ? at?.container : undefined);

  const pickRoom = (id: string) => {
    setRoomId(id);
    setContainerId(null);
    if (id === NONE) onChange(null);
  };
  const pickContainer = (c: Container) => {
    setContainerId(c.id);
    if (c.target) onChange(c.target);
  };
  const isValue = (t: PlacementTarget | null) => !!t && !!value && t.type === value.type && t.id === value.id;

  return (
    <div className="picker">
      {label && <h3 className="picker-label">{label}</h3>}
      <div>
        <p className="step-h">{strings.picker.room}</p>
        <div className="picker-chips" role="radiogroup" aria-label={strings.picker.room} onKeyDown={roveRadios}>
          {rooms.map((r) => (
            <button
              key={r.id}
              type="button"
              role="radio"
              aria-checked={roomSel === r.id}
              tabIndex={roomSel === r.id ? 0 : -1}
              className="picker-chip"
              onClick={() => pickRoom(r.id)}
            >
              {r.name}
              <span className="picker-chip-count">{r.containers.length}</span>
            </button>
          ))}
          <button
            type="button"
            role="radio"
            aria-checked={roomSel === NONE}
            tabIndex={roomSel === NONE ? 0 : -1}
            className="picker-chip"
            onClick={() => pickRoom(NONE)}
          >
            {strings.plants.notPlaced}
          </button>
        </div>
      </div>

      {room && (
        <div>
          <p className="step-h">{strings.picker.system}</p>
          {room.containers.length === 0 ? (
            <p className="muted small">{strings.places.emptyRoom}</p>
          ) : (
            <div className="picker-cards" role="radiogroup" aria-label={strings.picker.system} onKeyDown={roveRadios}>
              {room.containers.map((c, i) => (
                <button
                  key={c.id}
                  type="button"
                  role="radio"
                  aria-checked={container?.id === c.id}
                  tabIndex={(container ? container.id === c.id : i === 0) ? 0 : -1}
                  className="picker-card"
                  onClick={() => pickContainer(c)}
                >
                  <MiniDots c={c} />
                  <span className="picker-card-text">
                    <b className="ellipsis">{c.name}</b>
                    <small className="muted">{c.summary}</small>
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {container?.grid && (
        <div>
          <p className="step-h">{strings.picker.spot(container.name)}</p>
          <div className="picker-lid">
            <div
              className="picker-holes"
              role="radiogroup"
              aria-label={strings.picker.spot(container.name)}
              onKeyDown={roveRadios}
              style={{ gridTemplateColumns: `repeat(${container.grid.cols}, var(--hole-cell))` }}
            >
              {container.spots.map((s) => {
                const target: PlacementTarget = { type: "site", id: s.siteId };
                const stop = container.spots.some((x) => isValue({ type: "site", id: x.siteId }))
                  ? isValue(target)
                  : s === container.spots.find((x) => x.state !== "taken");
                const picked = isValue(target) && s.state !== "here";
                const state = picked ? "pick" : s.state;
                return (
                  <button
                    key={s.siteId}
                    type="button"
                    role="radio"
                    aria-checked={isValue(target)}
                    aria-label={strings.picker.spotAria(s.label, s.state, s.occupant?.name)}
                    disabled={s.state === "taken"}
                    tabIndex={stop ? 0 : -1}
                    className={`picker-hole picker-hole-${state}`}
                    onClick={() => onChange(target)}
                  >
                    <span className="picker-ring">
                      {s.state === "taken" && s.occupant ? (
                        <PlantGlyph name={s.occupant.icon} size={26} />
                      ) : s.state === "here" ? (
                        s.occupant ? (
                          <PlantGlyph name={s.occupant.icon} size={26} />
                        ) : (
                          <Icon name="plants" size={24} />
                        )
                      ) : picked ? (
                        <Icon name="check" size={26} />
                      ) : null}
                    </span>
                    <span className="picker-hole-name ellipsis">
                      {s.state === "here" ? strings.picker.hereNow : s.state === "taken" ? s.occupant?.name : s.label}
                    </span>
                    {s.state !== "free" && <span className="picker-hole-spot">{s.label}</span>}
                  </button>
                );
              })}
            </div>
            <p className="muted small">{strings.picker.hint}</p>
          </div>
        </div>
      )}
    </div>
  );
}

function MiniDots({ c }: { c: Container }) {
  if (!c.grid)
    return (
      <span className="picker-mini picker-mini-icon">
        <Icon name={c.kind === "vessel" ? "propagate" : "plants"} size={20} />
      </span>
    );
  return (
    <span className="picker-mini" style={{ gridTemplateColumns: `repeat(${c.grid.cols}, 10px)` }} aria-hidden="true">
      {c.spots.map((s) => (
        <span key={s.siteId} className={s.state === "free" ? "dot dot-free" : "dot"} />
      ))}
    </span>
  );
}
