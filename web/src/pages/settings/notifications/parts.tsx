import { TOPIC_WORDS, TOPICS, type Topic, type Topics } from "@rhizel/shared";
import { type ReactNode, useId, useState } from "react";
import { Icon } from "../../../components/icons";
import { Switch } from "../../../components/Switch";
import { strings } from "../../../strings";
import { type lastResult, type Tone, toggleTopic } from "../notifyWords";

const T = strings.notify;

/** The Services section, so a device's help can take the reader there. */
export const SERVICES_ID = "notify-services";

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

/**
 * What a phone or service receives (M5a design §3): Everything, then a switch per category with one line on what
 * it covers. With Everything on, the categories show on and fixed. The last one can't be turned off.
 */
export function TopicSwitches({ topics, onChange }: { topics: Topics; onChange: (t: Topics) => void }) {
  const [refused, setRefused] = useState(false);
  const all = topics.includes("*");
  const flip = (t: Topics[number]) => {
    const next = toggleTopic(topics, t);
    setRefused(next === topics);
    if (next !== topics) onChange(next);
  };
  return (
    <div className="stack-tight">
      <span className="field-label">{T.receives}</span>
      <div className="kit-card topic-switches">
        <div className="switch-row">
          <span className="switch-row-text">
            <b>{T.everything}</b>
            <small className="muted">{T.everythingLine}</small>
          </span>
          <Switch label={T.everything} on={all} onChange={() => flip("*")} />
        </div>
        {TOPICS.map((t) => (
          <div key={t} className="switch-row">
            <span className="switch-row-text">
              <b>{TOPIC_WORDS[t].label}</b>
              <small className="muted">{TOPIC_WORDS[t].line}</small>
            </span>
            <Switch
              label={TOPIC_WORDS[t].label}
              on={all || topics.includes(t)}
              disabled={all}
              onChange={() => flip(t)}
            />
          </div>
        ))}
      </div>
      {refused && (
        <p className="muted small" role="status">
          {T.needOne}
        </p>
      )}
    </div>
  );
}

/** "Send test" with which category it shows (M5a): a plain test, or how Urgent, Warnings … arrive. */
export function TestButton({ busy, onSend }: { busy: boolean; onSend: (topic?: Topic) => void }) {
  const [topic, setTopic] = useState<Topic | "">("");
  const id = useId();
  return (
    <span className="test-pick">
      <label className="visually-hidden" htmlFor={id}>
        {T.testWhich}
      </label>
      <select id={id} className="test-select" value={topic} onChange={(e) => setTopic(e.target.value as Topic | "")}>
        <option value="">{T.testPlain}</option>
        {TOPICS.map((t) => (
          <option key={t} value={t}>
            {TOPIC_WORDS[t].label}
          </option>
        ))}
      </select>
      <button type="button" className="button-soft" disabled={busy} onClick={() => onSend(topic || undefined)}>
        {T.sendTest}
      </button>
    </span>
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
