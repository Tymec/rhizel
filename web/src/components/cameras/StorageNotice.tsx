import type { CameraStorageView } from "@rhizel/shared";
import { Link } from "react-router";
import { strings } from "../../strings";

const S = strings.cameras.storage;

/** Storage is full or over: since when, what happens now, and the ways out. */
export function StorageNotice({ storage, onFree }: { storage: CameraStorageView; onFree: () => void }) {
  const { state, at_limit } = storage;
  if (!state) return null;
  const disk = state.reason === "disk";
  const [title, body] = disk
    ? [S.diskFull, S.diskSince(state.since)]
    : at_limit === "stop"
      ? [S.full, S.stoppedSince(state.since)]
      : at_limit === "delete_oldest"
        ? [S.full, S.deletingSince(state.since)]
        : [S.over, S.warnSince(state.since)];
  return (
    <div className="notice-warn stack-tight" role="status">
      <b>{title}</b>
      <span className="small">{body}</span>
      <div className="row-actions">
        <button type="button" className="button-soft" onClick={onFree}>
          {S.freeUp}
        </button>
        {/* The disk's own floor isn't a setting. */}
        {!disk && (
          <Link to="/settings/data#camera-storage" className="button-soft as-link">
            {S.changeLimit}
          </Link>
        )}
      </div>
    </div>
  );
}
