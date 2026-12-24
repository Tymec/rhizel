import type { ReactNode } from "react";
import { useOnline } from "../../offline/online";
import { strings } from "../../strings";

const S = strings.cameras.storage;

/** Asks before timelapse pictures are deleted: by a tap, or by a choice that would delete some later. */
export function AskDelete({
  title,
  children,
  busy,
  onCancel,
  onDelete,
}: {
  title: string;
  children: ReactNode;
  busy: boolean;
  onCancel: () => void;
  onDelete: () => void;
}) {
  const online = useOnline();
  return (
    <div className="notice-warn stack-tight" role="alert">
      <b>{title}</b>
      <span className="small">
        {children} {S.stays}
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
