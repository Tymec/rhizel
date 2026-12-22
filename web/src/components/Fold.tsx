import type { ReactNode } from "react";
import { Icon } from "./icons";

/** A closed-by-default section: one row with a label and a small note, opening to its body. */
export function Fold({
  label,
  meta,
  className,
  open,
  children,
}: {
  label: string;
  meta?: ReactNode;
  /** A look of its own on top of the framed row: `fold-flat` (the body sits on the page), `fold-form` (padded fields). */
  className?: string;
  /** Opens it, e.g. for a linked row inside. */
  open?: boolean;
  children: ReactNode;
}) {
  return (
    <details open={open} className={className ? `room-fold ${className}` : "room-fold"}>
      <summary>
        <span>{label}</span>
        <span className="room-fold-end">
          {meta !== undefined && <span className="muted small tabular">{meta}</span>}
          <Icon name="down" size={16} />
        </span>
      </summary>
      <div className="room-fold-body">{children}</div>
    </details>
  );
}
