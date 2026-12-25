import { type ReactNode, useState } from "react";
import { Link } from "react-router";
import { strings } from "../strings";
import { useWide } from "../useWide";
import { Icon, type IconName } from "./icons";

export function Card({
  children,
  pad = false,
  className = "",
}: {
  children: ReactNode;
  pad?: boolean;
  className?: string;
}) {
  return <div className={`kit-card${pad ? " kit-card-pad" : ""}${className ? ` ${className}` : ""}`}>{children}</div>;
}

type PanelProps = { label: string; title: ReactNode; meta?: ReactNode; action?: ReactNode; children: ReactNode };

/** A group panel (a room on Places, a vessel on Propagate; UI design §11.3). The action sits in the header on wide screens and as a row at the bottom on the phone. */
export function Panel({ label, title, meta, action, children }: PanelProps) {
  const wide = useWide();
  return (
    <section aria-label={label} className="panel group-panel">
      <div className="panel-head">
        <div className="panel-title">{title}</div>
        {meta && <span className="panel-meta">{meta}</span>}
        {wide && action && <span className="panel-action">{action}</span>}
      </div>
      <div className="panel-body">{children}</div>
      {!wide && action && <div className="panel-foot">{action}</div>}
    </section>
  );
}

export function GroupHeader({ title, sub, count }: { title: ReactNode; sub?: ReactNode; count?: number }) {
  return (
    <div className="group-h">
      <span className="group-h-title">{title}</span>
      {sub && <span className="group-h-sub">{sub}</span>}
      {count !== undefined && <span className="group-h-count">{count}</span>}
    </div>
  );
}

type RowProps = {
  to?: string;
  /** Router state for `to`, e.g. where that page's way back leads. */
  state?: unknown;
  onClick?: () => void;
  lead?: ReactNode;
  title: ReactNode;
  sub?: ReactNode;
  badges?: ReactNode;
  side?: ReactNode;
  chevron?: boolean;
  /** "dim" greys the row (something that has ended). */
  dim?: boolean;
  /** "danger" styles the row title in `--danger` (destructive actions). */
  danger?: boolean;
  /** The row that is selected right now (a picker's current choice). */
  current?: boolean;
  /** One of a radio group's choices (wrap the rows in `role="radiogroup"`): announced as selected or not. */
  radio?: boolean;
};

/** A list row inside a Card: a link, a button, or plain. Title and sub are ellipsized. */
export function Row({
  to,
  state,
  onClick,
  lead,
  title,
  sub,
  badges,
  side,
  chevron,
  dim,
  danger,
  current,
  radio,
}: RowProps) {
  const cls = ["kit-row", dim && "kit-row-dim", danger && "kit-row-danger", current && "kit-row-current"]
    .filter(Boolean)
    .join(" ");
  const cur = current && !radio ? ("true" as const) : undefined;
  const body = (
    <>
      {lead}
      <span className="kit-row-main">
        <span className="kit-row-title ellipsis">{title}</span>
        {sub && <span className="kit-row-sub ellipsis">{sub}</span>}
        {badges && <span className="kit-row-badges">{badges}</span>}
      </span>
      {side && <span className="kit-row-side">{side}</span>}
      {chevron && <Icon name="forward" size={16} className="kit-row-chevron" />}
      {radio && current && <Icon name="check" size={18} className="kit-row-check" />}
    </>
  );
  if (to)
    return (
      <Link to={to} state={state} className={cls} aria-current={cur}>
        {body}
      </Link>
    );
  if (onClick && radio)
    return (
      <button type="button" role="radio" aria-checked={Boolean(current)} className={cls} onClick={onClick}>
        {body}
      </button>
    );
  if (onClick)
    return (
      <button type="button" className={cls} onClick={onClick} aria-current={cur}>
        {body}
      </button>
    );
  return (
    <div className={cls} aria-current={cur}>
      {body}
    </div>
  );
}

export function Badge({
  tone,
  children,
  title,
}: {
  tone: "warn" | "ok" | "plain" | "danger";
  children: ReactNode;
  title?: string;
}) {
  return (
    <span className={`badge badge-${tone}`} title={title}>
      {children}
    </span>
  );
}

export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <Icon name="check" size={36} />
      <b>{title}</b>
      {children}
    </div>
  );
}

/** A dashed "nothing here yet" box, with an optional link to fix it. */
export function EmptyBox({
  text,
  icon = "places",
  to,
  link,
  onGo,
  onAdd,
}: {
  text: string;
  icon?: IconName;
  to?: string;
  link?: string;
  onGo?: () => void;
  /** The action opens a sheet on this page instead of leading somewhere: `link` is then a button. */
  onAdd?: () => void;
}) {
  return (
    <div className="empty-box">
      <Icon name={icon} size={24} />
      <span className="empty-box-text">{text}</span>
      {to && link && (
        <Link to={to} className="text-button" onClick={onGo}>
          <Icon name="plus" size={16} />
          {link}
        </Link>
      )}
      {!to && link && onAdd && (
        <button type="button" className="text-button" onClick={onAdd}>
          <Icon name="plus" size={16} />
          {link}
        </button>
      )}
    </div>
  );
}

export function PageTitle({ title, aside }: { title: string; aside?: ReactNode }) {
  return (
    <div className="page-title">
      <h1>{title}</h1>
      {aside && <span className="page-title-aside">{aside}</span>}
    </div>
  );
}

/** Sticky bar for detail pages: back link (phone) or breadcrumb (wide) on the left, an optional menu on the right. */
export function TopBar({
  backTo,
  backLabel,
  title,
  menu,
}: {
  backTo: string;
  backLabel: string;
  title?: string;
  menu?: ReactNode;
}) {
  const wide = useWide();
  return (
    <div className="top-bar">
      {wide ? (
        <nav aria-label={strings.breadcrumb} className="crumbs">
          <Link to={backTo}>{backLabel}</Link>
          {title && (
            <>
              <Icon name="forward" size={14} />
              <span className="crumbs-here ellipsis">{title}</span>
            </>
          )}
        </nav>
      ) : (
        <Link to={backTo} className="top-bar-back">
          <Icon name="back" size={20} />
          {backLabel}
        </Link>
      )}
      {menu}
    </div>
  );
}

type SegmentedProps<T extends string> = {
  value: T;
  /** `name` is what a screen reader says when the label alone isn't enough. */
  options: { value: T; label: string; name?: string }[];
  onChange: (v: T) => void;
  label: string;
  describedBy?: string;
};

export function Segmented<T extends string>({ value, options, onChange, label, describedBy }: SegmentedProps<T>) {
  return (
    <div className="segmented" role="group" aria-label={label} aria-describedby={describedBy}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-label={o.name}
          aria-pressed={o.value === value}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** A per-device choice in localStorage (falls back to memory when storage is blocked). */
export function useStoredChoice<T extends string>(key: string, fallback: T): [T, (v: T) => void] {
  const [value, setValue] = useState<T>(() => {
    try {
      return (localStorage.getItem(key) as T | null) ?? fallback;
    } catch {
      return fallback;
    }
  });
  const set = (v: T) => {
    setValue(v);
    try {
      localStorage.setItem(key, v);
    } catch {
      // memory only
    }
  };
  return [value, set];
}
