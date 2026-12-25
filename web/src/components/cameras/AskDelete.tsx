import type { ReactNode } from "react";
import { useOnline } from "../../offline/online";
import { strings } from "../../strings";

const S = strings.cameras.storage;

/** Asks before timelapse pictures are deleted: by a tap, or by a choice that would delete some later. */
export function AskDelete({
  title,
  children,
  after = S.stays,
  busy,
  onCancel,
  onDelete,
}: {
  title: string;
  children: ReactNode;
  /** What follows the text; the camera pictures' words unless said otherwise. */
  after?: string;
  busy: boolean;
  onCancel: () => void;
  onDelete: () => void;
}) {
  const online = useOnline();
  return (
    <div className="notice-warn stack-tight" role="alert">
      <b>{title}</b>
      <span className="small">
        {children} {after}
      </span>
      <div className="row-actions">
        <button type="button" className="button-soft" onClick={onCancel}>
          {strings.actions.cancel}
        </button>
        <button type="button" className="button-danger" disabled={!online || busy} onClick={onDelete}>
          {S.delete}
        </button>
      </div>
    </div>
  );
}
