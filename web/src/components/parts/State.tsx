import type { ReactNode } from "react";
import { Link } from "react-router";
import { Icon, type IconName } from "../icons";

const ICONS = { ok: "check", todo: "today", wait: "clock", warn: "warn", danger: "warn" } satisfies Record<
  string,
  IconName
>;

/**
 * How things stand: ready, to do, waiting, a warning or a danger, always in this one shape.
 * A danger is an alert, read out as it appears; ready, waiting and a warning are status texts; "to do" is plain.
 */
export function State({
  kind,
  title,
  text,
  icon,
  action,
  to,
}: {
  kind: keyof typeof ICONS;
  title: string;
  text?: string;
  /** Instead of the kind's own icon. */
  icon?: IconName;
  action?: ReactNode;
  /** The whole state is a link. */
  to?: string;
}) {
  const body = (
    <>
      <span className="part-state-mark">
        <Icon name={icon ?? ICONS[kind]} size={24} />
      </span>
      <div className="part-state-text">
        <h2>{title}</h2>
        {text && <p>{text}</p>}
      </div>
    </>
  );
  return (
    <div
      className={`part-state part-state-${kind}`}
      role={kind === "danger" ? "alert" : kind === "todo" ? undefined : "status"}
    >
      {to ? (
        <Link to={to} className="part-state-in">
          {body}
          <Icon name="forward" size={18} />
        </Link>
      ) : (
        <div className="part-state-in">
          {body}
          {action}
        </div>
      )}
    </div>
  );
}
