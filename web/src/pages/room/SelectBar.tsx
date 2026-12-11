import { useOnline } from "../../offline/online";
import { strings } from "../../strings";

type Props = { count: number; onCancel: () => void; onMove: () => void };

/** While picking things to move: how many are ticked, Cancel and Move. Moving is a write, so it needs a connection. */
export function SelectBar({ count, onCancel, onMove }: Props) {
  const online = useOnline();
  return (
    <div className="select-bar">
      <b className="tabular select-bar-count" aria-live="polite">
        {strings.areas.selected(count)}
      </b>
      <button type="button" className="button-soft" onClick={onCancel}>
        {strings.actions.cancel}
      </button>
      <button type="button" className="button-main" disabled={count === 0 || !online} onClick={onMove}>
        {strings.areas.move}
      </button>
      {!online && <p className="muted small select-bar-note">{strings.offline.needsConnection}</p>}
    </div>
  );
}
