import { useState } from "react";
import { strings } from "../../strings";
import { Sheet } from "../Sheet";
import { usePickerRooms } from "../SpotPicker";
import { CareTiles } from "./CareTiles";

/** Log care anywhere: pick a room and a system or vessel, then tap its care (UI design §11.1 Quick log). */
export function QuickLog({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Sheet open={open} title={strings.today.quickLog} onClose={onClose} size="wide">
      {open && <QuickLogBody />}
    </Sheet>
  );
}

function QuickLogBody() {
  const rooms = usePickerRooms(null);
  const [roomId, setRoomId] = useState<string | null>(null);
  const [pick, setPick] = useState<{ type: "system" | "vessel"; id: string } | null>(null);
  if (!rooms) return <div className="skel skel-card" aria-hidden="true" />;
  const room = rooms.find((r) => r.id === roomId);
  return (
    <div className="picker">
      <div>
        <p className="step-h">{strings.picker.room}</p>
        <div className="picker-chips" role="radiogroup" aria-label={strings.picker.room}>
          {rooms.map((r) => (
            <button
              key={r.id}
              type="button"
              role="radio"
              aria-checked={roomId === r.id}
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
        </div>
      )}
      {pick && <CareTiles key={pick.id} scope={pick} />}
    </div>
  );
}
