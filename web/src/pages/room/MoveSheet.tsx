import type { AreaView } from "@rhizel/shared";
import { useEffect, useState } from "react";
import { AreaKindIcon } from "../../components/areas/AreaKindIcon";
import { AreaSheet } from "../../components/areas/AreaSheet";
import { Icon } from "../../components/icons";
import { errorText } from "../../components/SaveForm";
import { Sheet } from "../../components/Sheet";
import { useOnline } from "../../offline/online";
import { strings } from "../../strings";

const NONE = "none";

type Props = {
  open: boolean;
  onClose: () => void;
  count: number;
  locationId: string;
  roomName: string;
  areas: AreaView[];
  /** The chosen area, or null for "No area". */
  onMove: (areaId: string | null) => void;
  busy: boolean;
  error?: unknown;
};

/** Where the ticked things go: one of the room's areas, or no area. A new area can be made on the way. */
export function MoveSheet({ open, onClose, count, locationId, roomName, areas, onMove, busy, error }: Props) {
  const online = useOnline();
  const [choice, setChoice] = useState<string | null>(null);
  const [making, setMaking] = useState(false);
  useEffect(() => {
    if (!open) {
      setChoice(null);
      setMaking(false);
    }
  }, [open]);
  const S = strings.areas;
  const option = (value: string, lead: AreaView["kind"] | null, name: string, sub?: string) => (
    <label key={value} className="kit-row move-option">
      <input type="radio" name="move-to" value={value} checked={choice === value} onChange={() => setChoice(value)} />
      <AreaKindIcon kind={lead} />
      <span className="kit-row-main">
        <span className="kit-row-title">{name}</span>
        {sub && <span className="kit-row-sub">{sub}</span>}
      </span>
    </label>
  );
  return (
    <>
      {/* The sheet steps aside while the area sheet is up, and keeps what was picked. */}
      <Sheet
        open={open && !making}
        title={S.moveTitle(count)}
        sub={roomName}
        onClose={onClose}
        footer={
          <>
            {error !== undefined && error !== null && (
              <p className="form-error" role="alert">
                {errorText(error)}
              </p>
            )}
            <button
              type="button"
              className="button-main"
              disabled={choice === null || busy || !online}
              onClick={() => onMove(choice === NONE ? null : choice)}
            >
              {S.move}
            </button>
            {!online && <p className="muted small">{strings.offline.needsConnection}</p>}
          </>
        }
      >
        <div className="stack-tight">
          <fieldset className="kit-card move-group">
            <legend className="visually-hidden">{S.moveTo}</legend>
            {areas.map((a) => option(a.id, a.kind, a.name, S.things(a.systems + a.vessels)))}
            {option(NONE, null, S.noArea)}
          </fieldset>
          <button type="button" className="link-button settings-add" onClick={() => setMaking(true)}>
            <Icon name="plus" size={16} />
            {S.newArea}
          </button>
        </div>
      </Sheet>
      <AreaSheet
        open={open && making}
        onClose={() => setMaking(false)}
        locationId={locationId}
        roomName={roomName}
        onSaved={(a) => setChoice(a.id)}
      />
    </>
  );
}
