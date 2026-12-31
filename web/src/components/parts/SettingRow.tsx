import type { ReactNode } from "react";

/** One setting, a row in a card: its name and line on the left, its control on the right. */
export function SettingRow({
  lead,
  name,
  text,
  wide,
  children,
}: {
  /** A picture or a sample before the name. */
  lead?: ReactNode;
  name: ReactNode;
  text?: ReactNode;
  /** Something that needs room (a time, a stepper): beside the control, on a phone on its own line under the name. */
  wide?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className={`part-setting${wide ? " has-wide" : ""}`}>
      {lead}
      <span className="part-setting-text">
        <b>{name}</b>
        {text && <small>{text}</small>}
      </span>
      {wide && <span className="part-setting-wide">{wide}</span>}
      {children && <span className="part-setting-control">{children}</span>}
    </div>
  );
}
