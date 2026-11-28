import { HHMM, TOPIC_WORDS, TOPICS, type Topics } from "@rhizel/shared";
import { type ReactNode, useEffect, useId, useState } from "react";
import { Icon } from "../../../components/icons";
import { strings } from "../../../strings";
import { type lastResult, type Tone, toggleTopic } from "../notifyWords";

const T = strings.notify;

/**
 * "08:00" as plain text (the browser's time input follows the OS language). Takes "8:00", "800" or "0800" too.
 * Saves when it loses focus or on Enter; anything else goes back to the saved value.
 */
export function TimeField({ label, value, onSave }: { label: string; value: string; onSave: (v: string) => void }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const commit = () => {
    const t = toHHMM(text);
    if (t && t !== value) onSave(t);
    setText(t ?? value);
  };
  return (
    <input
      type="text"
      inputMode="numeric"
      autoComplete="off"
      maxLength={5}
      placeholder="00:00"
      className="time-input"
      aria-label={label}
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
    />
  );
}

/** "8:00", "800", "0800", "08.00" → "08:00"; null when it isn't a time. */
function toHHMM(text: string): string | null {
  const m = /^(\d{1,2})[:.]?(\d{2})$/.exec(text.trim());
  if (!m) return null;
  const t = `${m[1]!.padStart(2, "0")}:${m[2]}`;
  return HHMM.safeParse(t).success ? t : null;
}

// ── Rows and pieces ─────────────────────────────────────────────────────

export function GroupLabel({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="settings-group">
      <h2>{children}</h2>
      {action}
    </div>
  );
}

export function ChannelRow({
  title,
  tone,
  line,
  onClick,
}: {
  title: string;
  tone: Tone;
  line: string;
  onClick?: () => void;
}) {
  const body = (
    <>
      <span className="kit-row-main">
        <span className="kit-row-title ellipsis">{title}</span>
        <span className="kit-row-sub notify-sub">
          <span className={`dot dot-${tone}`} aria-hidden="true" />
          <span className="ellipsis">{line}</span>
        </span>
      </span>
      {onClick && <Icon name="forward" size={18} />}
    </>
  );
  return onClick ? (
    <button type="button" className="kit-row" onClick={onClick}>
      {body}
    </button>
  ) : (
    <div className="kit-row">{body}</div>
  );
}

export function TopicChips({ topics, onChange }: { topics: Topics; onChange: (t: Topics) => void }) {
  const chips = [...TOPICS.map((t) => [t, TOPIC_WORDS[t].label] as const), ["*", T.everything] as const];
  return (
    <div className="stack-tight">
      <span className="field-label">{T.receives}</span>
      <div className="topic-chips">
        {chips.map(([t, label]) => {
          const on = topics.includes(t);
          return (
            <button
              key={t}
              type="button"
              className="topic-chip"
              aria-pressed={on}
              onClick={() => onChange(toggleTopic(topics, t))}
            >
              {on && <Icon name="check" size={15} />}
              {label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function Field({
  label,
  required,
  children,
  hint,
}: {
  label: string;
  required?: boolean;
  children: (id: string) => ReactNode;
  hint?: ReactNode;
}) {
  const id = useId();
  return (
    <div className="stack-tight">
      <label className={required ? "field-label field-req" : "field-label"} htmlFor={id}>
        {label}
      </label>
      {children(id)}
      {hint && <small className="muted small">{hint}</small>}
    </div>
  );
}

export const statusSub = (r: ReturnType<typeof lastResult>) => (
  <span className={r.tone === "bad" ? "danger-text" : undefined}>{r.detail ?? r.line}</span>
);

export function MoreLine({ label, hint, children }: { label: string; hint: string; children: ReactNode }) {
  return (
    <div className="notify-line notify-line-flat">
      <span className="notify-line-label">
        <b>{label}</b>
        <small className="muted">{hint}</small>
      </span>
      {children}
    </div>
  );
}
