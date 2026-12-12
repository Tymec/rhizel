import { useState } from "react";
import { Link } from "react-router";
import { useExtras } from "../../extras";
import { strings } from "../../strings";
import { Icon } from "../icons";
import { EmptyBox } from "../kit";
import { Sheet } from "../Sheet";
import { usePickerRooms } from "../SpotPicker";
import { CareTiles } from "./CareTiles";

/** Log care anywhere, or jump to adding a plant, seed packet, or wish (UI design §11.1, §12.3). */
export function QuickLog({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Sheet open={open} title={strings.today.quickLog} onClose={onClose} size="wide">
      {open && <QuickLogBody onClose={onClose} />}
    </Sheet>
  );
}

function QuickLogBody({ onClose }: { onClose: () => void }) {
  const rooms = usePickerRooms(null);
  const { supplies } = useExtras();
  const [roomId, setRoomId] = useState<string | null>(null);
  const [pick, setPick] = useState<{ type: "system" | "vessel"; id: string } | null>(null);
  const shortcuts = (
    <div className="quick-shortcuts">
      <Link to="/plants/new" className="quick-shortcut pressable" onClick={onClose}>
        <Icon name="plants" size={16} />
        <span>{strings.plants.add}</span>
      </Link>
      <Link to="/propagation?tab=seeds" className="quick-shortcut pressable" onClick={onClose}>
        <Icon name="propagate" size={16} />
        <span>{strings.packets.tabs.seeds}</span>
      </Link>
      {supplies && (
        <Link to="/propagation?tab=wishlist" className="quick-shortcut pressable" onClick={onClose}>
          <Icon name="plus" size={16} />
          <span>{strings.wishes.tab}</span>
        </Link>
      )}
    </div>
  );
  if (!rooms) return <div className="skel skel-card" aria-hidden="true" />;
  if (rooms.length === 0)
    return (
      <div className="picker">
        {shortcuts}
        <EmptyBox text={strings.shortAdd.noPlantsYet} to="/plants/new" link={strings.plants.add} onGo={onClose} />
      </div>
    );
  // Start in the first room that has something to log, falling back to the first room so the dialog never opens empty.
  const room = rooms.find((r) => r.id === roomId) ?? rooms.find((r) => r.containers.length > 0) ?? rooms[0];
  return (
    <div className="picker">
      {shortcuts}
      <div>
        <p className="step-h">{strings.picker.room}</p>
        <div className="picker-chips" role="radiogroup" aria-label={strings.picker.room}>
          {rooms.map((r) => (
            <button
              key={r.id}
              type="button"
              role="radio"
              aria-checked={room?.id === r.id}
              className="picker-chip"
              onClick={() => {
                setRoomId(r.id);
                setPick(null);
              }}
            >
              {r.name}
              <span className="picker-chip-count">{r.containers.length}</span>
            </button>
          ))}
        </div>
      </div>
      {room && (
        <div>
          <p className="step-h">{strings.picker.system}</p>
          {room.containers.length === 0 ? (
            <EmptyBox
              text={strings.picker.emptyRoom}
              to={`/systems/new?location_id=${room.id}`}
              link={strings.places.addSystem}
              onGo={onClose}
            />
          ) : (
            <div className="picker-cards" role="radiogroup" aria-label={strings.picker.system}>
              {room.containers.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  role="radio"
                  aria-checked={pick?.id === c.id}
                  className="picker-card"
                  onClick={() => setPick({ type: c.kind, id: c.id })}
                >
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
      {pick && <CareTiles key={pick.id} scope={pick} />}
    </div>
  );
}
