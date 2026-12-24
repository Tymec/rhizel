import type { ReactNode } from "react";
import { Switch } from "../Switch";

/** A switch with its line, one row of a camera's options. */
export function SwitchRow({
  title,
  line,
  badge,
  on,
  onChange,
}: {
  title: string;
  line: ReactNode;
  badge?: ReactNode;
  on: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <div className="switch-row">
      <span className="switch-row-text">
        <b>{title}</b>
        <span className="muted small">{line}</span>
      </span>
      {badge}
      <Switch label={title} on={on} onChange={onChange} />
    </div>
  );
}
