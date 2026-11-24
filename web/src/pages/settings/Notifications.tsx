import {
  type DeviceView,
  type HeartbeatInput,
  type HeartbeatView,
  HHMM,
  inQuietHours,
  SETTINGS_DEFAULTS,
  type TargetView,
  type Topics,
} from "@hydrocore/shared";
import { type ReactNode, useEffect, useId, useState } from "react";
import { usePatchSettings, useSettings } from "../../api/careQueries";
import {
  PushBlockedError,
  PushDismissedError,
  pushSupported,
  rememberThisDevice,
  subscribeThisDevice,
  thisDeviceId,
  useAddDevice,
  useAddTarget,
  useDeviceTopics,
  useNotify,
  usePatchTarget,
  usePingHeartbeat,
  useRemoveDevice,
  useRemoveTarget,
  useSaveHeartbeat,
  useTestDevice,
  useTestTarget,
} from "../../api/notifyQueries";
import { Icon } from "../../components/icons";
import { MiniStepper } from "../../components/MiniStepper";
import { errorText } from "../../components/SaveForm";
import { Sheet } from "../../components/Sheet";
import { Skeleton } from "../../components/Skeleton";
import { Switch } from "../../components/Switch";
import { useToast } from "../../components/Toast";
import { strings } from "../../strings";
import { dayText, lastResult, receivesText, type Tone, toggleTopic, whenText } from "./notifyWords";

const T = strings.notify;
const APPRISE_WIKI = "https://github.com/caronc/apprise/wiki";

/** Settings › Notifications: when, then devices, services and the heartbeat as calm rows; a row opens a sheet. */
export function Notifications() {
  const notify = useNotify();
  const tz = useSettings().data?.timezone ?? "UTC";
  return (
    <>
      <WhenCard />
      {notify.data ? (
        <>
          <Devices devices={notify.data.push.devices} publicKey={notify.data.push.public_key} tz={tz} />
          <Services targets={notify.data.targets} available={notify.data.apprise.available} tz={tz} />
          <Heartbeat hb={notify.data.heartbeat} tz={tz} />
        </>
      ) : notify.isError ? (
        <p role="alert">{errorText(notify.error)}</p>
      ) : (
        <Skeleton kind="rows" rows={3} />
      )}
    </>
  );
}

// ── When ────────────────────────────────────────────────────────────────

function WhenCard() {
  const settings = useSettings();
  const save = usePatchSettings();
  const toast = useToast();
  const s = settings.data;
  const patch = (p: Parameters<typeof save.mutate>[0]) =>
    save.mutate(p, { onError: (err) => toast.show(errorText(err)) });
  if (!s) return <Skeleton kind="rows" rows={3} />;
  const digest = s.digest_time ?? null;
  // null = off for both.
  const quiet = s.quiet_hours ?? null;
  const late = s.escalate_after_days ?? null;
  return (
    <section aria-label={T.when} className="kit-card">
      <div className="notify-line">
        <b className="notify-line-label">{T.digest}</b>
        {digest !== null && <TimeField label={T.digestTime} value={digest} onSave={(v) => patch({ digest_time: v })} />}
        <Switch
          label={T.digest}
          on={digest !== null}
          onChange={(on) => patch({ digest_time: on ? SETTINGS_DEFAULTS.digest_time : null })}
        />
      </div>
      {digest !== null && quiet && inQuietHours(digest, quiet) && (
        <p className="notify-note">{T.digestWaits(quiet.to)}</p>
      )}
      <div className="notify-line">
        <b className="notify-line-label">{T.quietHours}</b>
        {quiet && (
          <span className="notify-times">
            <TimeField
              label={T.quietFrom}
              value={quiet.from}
              onSave={(v) => patch({ quiet_hours: { ...quiet, from: v } })}
            />
            <span className="muted">–</span>
            <TimeField
              label={T.quietUntil}
              value={quiet.to}
              onSave={(v) => patch({ quiet_hours: { ...quiet, to: v } })}
            />
          </span>
        )}
        <Switch
          label={T.quietHours}
          on={quiet !== null}
          onChange={(on) => patch({ quiet_hours: on ? SETTINGS_DEFAULTS.quiet_hours : null })}
        />
      </div>
      <div className="notify-line">
        <span className="notify-line-label">
          <b>{T.lateAfter}</b>
          <small className="muted">{T.lateHint}</small>
        </span>
        {late !== null && (
          <MiniStepper
            label={T.lateAfter}
            value={late}
            min={1}
            max={30}
            format={T.days}
            onChange={(v) => patch({ escalate_after_days: v })}
          />
        )}
        <Switch
          label={T.lateAfter}
          on={late !== null}
          onChange={(on) => patch({ escalate_after_days: on ? SETTINGS_DEFAULTS.escalate_after_days : null })}
        />
      </div>
    </section>
  );
}

/**
 * "08:00" as plain text (the browser's time input follows the OS language). Takes "8:00", "800" or "0800" too.
 * Saves when it loses focus or on Enter; anything else goes back to the saved value.
 */
function TimeField({ label, value, onSave }: { label: string; value: string; onSave: (v: string) => void }) {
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
export function toHHMM(text: string): string | null {
  const m = /^(\d{1,2})[:.]?(\d{2})$/.exec(text.trim());
  if (!m) return null;
  const t = `${m[1]!.padStart(2, "0")}:${m[2]}`;
  return HHMM.safeParse(t).success ? t : null;
}

// ── Rows and pieces ─────────────────────────────────────────────────────

function GroupLabel({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="settings-group">
      <h2>{children}</h2>
      {action}
    </div>
  );
}

function ChannelRow({ title, tone, line, onClick }: { title: string; tone: Tone; line: string; onClick?: () => void }) {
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

function TopicChips({ topics, onChange }: { topics: Topics; onChange: (t: Topics) => void }) {
  const chips = [
    ["digest", T.digestChip],
    ["alert", T.alerts],
    ["*", T.everything],
  ] as const;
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

function Field({ label, children, hint }: { label: string; children: (id: string) => ReactNode; hint?: ReactNode }) {
  const id = useId();
  return (
    <div className="stack-tight">
      <label className="field-label" htmlFor={id}>
        {label}
      </label>
      {children(id)}
      {hint && <small className="muted small">{hint}</small>}
    </div>
  );
}

const statusSub = (r: ReturnType<typeof lastResult>) => (
  <span className={r.tone === "bad" ? "danger-text" : undefined}>{r.detail ?? r.line}</span>
);

// ── Devices ─────────────────────────────────────────────────────────────

function Devices({ devices, publicKey, tz }: { devices: DeviceView[]; publicKey: string; tz: string }) {
  const [openId, setOpenId] = useState<string | null>(null);
  const mine = thisDeviceId();
  const opened = devices.find((d) => d.id === openId);
  const name = (d: DeviceView) => deviceName(d, devices, mine, tz);
  return (
    <>
      <GroupLabel>{T.devices}</GroupLabel>
      <section aria-label={T.devices} className="kit-card">
        {!devices.some((d) => d.id === mine) && <ThisDeviceRow publicKey={publicKey} />}
        {devices.map((d) => (
          <ChannelRow
            key={d.id}
            title={name(d)}
            tone={lastResult(d.status, true, tz).tone}
            line={`${receivesText(d.topics)} · ${lastResult(d.status, true, tz).line}`}
            onClick={() => setOpenId(d.id)}
          />
        ))}
      </section>
      {opened && (
        <DeviceSheet
          device={opened}
          title={name(opened)}
          isThis={opened.id === mine}
          tz={tz}
          onClose={() => setOpenId(null)}
        />
      )}
    </>
  );
}

/** The label, plus "this device", or the day it was added when another device has the same label. */
function deviceName(d: DeviceView, all: DeviceView[], mine: string | null, tz: string): string {
  if (d.id === mine) return `${d.label} · ${T.thisOne}`;
  if (all.some((o) => o.id !== d.id && o.label === d.label))
    return `${d.label} · ${T.added(dayText(d.created_at, tz))}`;
  return d.label;
}

function ThisDeviceRow({ publicKey }: { publicKey: string }) {
  const add = useAddDevice();
  const toast = useToast();
  const supported = pushSupported();
  const [blocked, setBlocked] = useState(() => supported && Notification.permission === "denied");
  const [busy, setBusy] = useState(false);
  if (!supported) return <ChannelRow title={T.thisDevice} tone="off" line={T.unsupported} />;
  if (blocked) return <ChannelRow title={T.thisDevice} tone="bad" line={T.blocked} />;
  const turnOn = async () => {
    setBusy(true);
    try {
      const input = await subscribeThisDevice(publicKey);
      const { id } = await add.mutateAsync(input);
      rememberThisDevice(id);
      toast.show(T.turnedOn);
    } catch (err) {
      if (err instanceof PushBlockedError) setBlocked(true);
      else if (err instanceof PushDismissedError) toast.show(T.notAllowed);
      else toast.show(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <ChannelRow
      title={T.thisDevice}
      tone="off"
      line={busy ? strings.actions.saving : T.turnOn}
      onClick={busy ? undefined : () => void turnOn()}
    />
  );
}

function DeviceSheet({
  device,
  title,
  isThis,
  tz,
  onClose,
}: {
  device: DeviceView;
  title: string;
  isThis: boolean;
  tz: string;
  onClose: () => void;
}) {
  const setTopics = useDeviceTopics();
  const test = useTestDevice();
  const remove = useRemoveDevice();
  const toast = useToast();
  const [topics, setLocal] = useState<Topics>(device.topics);
  const choose = (t: Topics) => {
    const before = topics;
    setLocal(t);
    setTopics.mutate(
      { id: device.id, topics: t },
      {
        onError: (err) => {
          setLocal(before);
          toast.show(errorText(err));
        },
      },
    );
  };
  return (
    <Sheet
      open
      title={title}
      sub={statusSub(lastResult(device.status, true, tz))}
      onClose={onClose}
      footer={
        <button
          type="button"
          className="button-soft"
          disabled={test.isPending}
          onClick={() =>
            test.mutate(device.id, {
              onSuccess: () => toast.show(T.testSent),
              onError: (err) => toast.show(errorText(err)),
            })
          }
        >
          {T.sendTest}
        </button>
      }
    >
      <div className="stack">
        <TopicChips topics={topics} onChange={choose} />
        <button
          type="button"
          className="link-button danger-text sheet-remove"
          disabled={remove.isPending}
          onClick={() =>
            remove.mutate(device.id, {
              onSuccess: () => {
                if (isThis) rememberThisDevice(null);
                toast.show(T.removed);
                onClose();
              },
              onError: (err) => toast.show(errorText(err)),
            })
          }
        >
          {T.removeDevice}
        </button>
      </div>
    </Sheet>
  );
}

// ── Services (Apprise) ──────────────────────────────────────────────────

function Services({ targets, available, tz }: { targets: TargetView[]; available: boolean; tz: string }) {
  const [open, setOpen] = useState<string | "new" | null>(null);
  const opened = open === "new" ? null : targets.find((t) => t.id === open);
  return (
    <>
      <GroupLabel
        action={
          available && (
            <button
              type="button"
              className="link-button settings-add"
              aria-label={T.addService}
              onClick={() => setOpen("new")}
            >
              <Icon name="plus" size={16} />
              {T.add}
            </button>
          )
        }
      >
        {T.services}
      </GroupLabel>
      <section aria-label={T.services} className="kit-card">
        {!available && (
          <div className="kit-row notify-empty">
            <span className="kit-row-main">
              <span className="kit-row-title">{T.noApprise}</span>
              <span className="kit-row-sub">{T.noAppriseHint}</span>
            </span>
          </div>
        )}
        {available && !targets.length && <p className="notify-empty muted">{T.noServices}</p>}
        {targets.map((t) => {
          const r = lastResult(t.status, t.enabled, tz);
          return (
            <ChannelRow
              key={t.id}
              title={t.name}
              tone={r.tone}
              line={`${receivesText(t.topics)} · ${r.line}`}
              onClick={() => setOpen(t.id)}
            />
          );
        })}
      </section>
      {(open === "new" || opened) && (
        <ServiceSheet key={open} target={opened ?? null} tz={tz} onClose={() => setOpen(null)} />
      )}
    </>
  );
}

function ServiceSheet({ target, tz, onClose }: { target: TargetView | null; tz: string; onClose: () => void }) {
  const add = useAddTarget();
  const patch = usePatchTarget();
  const test = useTestTarget();
  const remove = useRemoveTarget();
  const toast = useToast();
  const [name, setName] = useState(target?.name ?? "");
  const [url, setUrl] = useState("");
  const [topics, setTopics] = useState<Topics>(target?.topics ?? ["*"]);
  const [enabled, setEnabled] = useState(target?.enabled ?? true);
  const busy = add.isPending || patch.isPending;
  const fail = (err: unknown) => toast.show(errorText(err));
  const done = () => {
    toast.show(T.saved);
    onClose();
  };

  const save = () => {
    if (!target)
      return add.mutate({ name: name.trim(), url: url.trim(), topics, enabled }, { onSuccess: done, onError: fail });
    const changes = {
      ...(name.trim() !== target.name && { name: name.trim() }),
      ...(url.trim() && { url: url.trim() }),
      ...(topics.join() !== target.topics.join() && { topics }),
      ...(enabled !== target.enabled && { enabled }),
    };
    if (!Object.keys(changes).length) return onClose();
    patch.mutate({ id: target.id, patch: changes }, { onSuccess: done, onError: fail });
  };

  return (
    <Sheet
      open
      title={target?.name ?? T.newService}
      sub={target && statusSub(lastResult(target.status, target.enabled, tz))}
      onClose={onClose}
      footer={
        <div className="sheet-buttons">
          {target && (
            <button
              type="button"
              className="button-soft"
              disabled={test.isPending}
              onClick={() => test.mutate(target.id, { onSuccess: () => toast.show(T.testSent), onError: fail })}
            >
              {T.sendTest}
            </button>
          )}
          <button
            type="button"
            className="button-primary"
            disabled={busy || !name.trim() || (!target && !url.trim())}
            onClick={save}
          >
            {strings.actions.save}
          </button>
        </div>
      }
    >
      <div className="stack">
        {target && (
          <div className="notify-line notify-line-flat">
            <b className="notify-line-label">{T.onShort}</b>
            <Switch label={T.on(target.name)} on={enabled} onChange={setEnabled} autoFocus />
          </div>
        )}
        <Field label={T.name}>
          {(id) => <input id={id} value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />}
        </Field>
        <Field
          label={T.appriseLink}
          hint={
            <>
              {T.linkHint}{" "}
              <a href={APPRISE_WIKI} target="_blank" rel="noreferrer">
                {T.allServices}
              </a>
            </>
          }
        >
          {(id) => (
            <input
              id={id}
              value={url}
              autoComplete="off"
              spellCheck={false}
              placeholder={target ? T.savedReplace : "gotifys://host/token"}
              onChange={(e) => setUrl(e.target.value)}
            />
          )}
        </Field>
        <TopicChips topics={topics} onChange={setTopics} />
        {target && (
          <button
            type="button"
            className="link-button danger-text sheet-remove"
            disabled={remove.isPending}
            onClick={() =>
              remove.mutate(target.id, {
                onSuccess: () => {
                  toast.show(T.removed);
                  onClose();
                },
                onError: fail,
              })
            }
          >
            {T.removeService}
          </button>
        )}
      </div>
    </Sheet>
  );
}

// ── Heartbeat ───────────────────────────────────────────────────────────

function Heartbeat({ hb, tz }: { hb: HeartbeatView; tz: string }) {
  const [open, setOpen] = useState(false);
  const r = lastResult(hb.status, hb.enabled, tz);
  const last =
    r.tone === "bad" ? T.lastPingFailed : hb.status.ok_at ? T.lastPing(whenText(hb.status.ok_at, tz)) : T.nothingYet;
  return (
    <>
      <GroupLabel>{T.heartbeat}</GroupLabel>
      <section aria-label={T.heartbeat} className="kit-card">
        <ChannelRow
          title={hb.host ?? T.notSetUp}
          tone={hb.enabled ? r.tone : "off"}
          line={hb.enabled ? `${T.everyLine(hb.every_min)} · ${last}` : T.heartbeatOff}
          onClick={() => setOpen(true)}
        />
      </section>
      {open && <HeartbeatSheet hb={hb} tz={tz} onClose={() => setOpen(false)} />}
    </>
  );
}

function HeartbeatSheet({ hb, tz, onClose }: { hb: HeartbeatView; tz: string; onClose: () => void }) {
  const save = useSaveHeartbeat();
  const ping = usePingHeartbeat();
  const toast = useToast();
  const [enabled, setEnabled] = useState(hb.host ? hb.enabled : true);
  const [url, setUrl] = useState("");
  const [failUrl, setFailUrl] = useState("");
  const [clearFail, setClearFail] = useState(false);
  const [n, setN] = useState({
    every_min: hb.every_min,
    timeout_s: hb.timeout_s,
    retries: hb.retries,
    retry_delay_s: hb.retry_delay_s,
  });
  const set = (k: keyof typeof n) => (v: number) => setN((o) => ({ ...o, [k]: v }));
  const fail = (err: unknown) => toast.show(errorText(err));

  const submit = () => {
    const body: HeartbeatInput = {
      enabled,
      ...(url.trim() && { url: url.trim() }),
      ...(failUrl.trim() ? { fail_url: failUrl.trim() } : clearFail ? { fail_url: null } : {}),
      ...n,
    };
    save.mutate(body, {
      onSuccess: () => {
        toast.show(T.saved);
        onClose();
      },
      onError: fail,
    });
  };

  return (
    <Sheet
      open
      title={T.heartbeat}
      sub={hb.host ? <HeartbeatStatus hb={hb} tz={tz} /> : undefined}
      onClose={onClose}
      footer={
        <div className="sheet-buttons">
          <button
            type="button"
            className="button-soft"
            disabled={!hb.host || ping.isPending}
            onClick={() => ping.mutate(undefined, { onSuccess: () => toast.show(T.pinged), onError: fail })}
          >
            {T.pingNow}
          </button>
          <button
            type="button"
            className="button-primary"
            disabled={save.isPending || (enabled && !hb.host && !url.trim())}
            onClick={submit}
          >
            {strings.actions.save}
          </button>
        </div>
      }
    >
      <div className="stack">
        <div className="notify-line notify-line-flat">
          <b className="notify-line-label">{T.onShort}</b>
          <Switch label={T.on(T.heartbeat)} on={enabled} onChange={setEnabled} autoFocus={!!hb.host} />
        </div>
        <Field label={T.link}>
          {(id) => (
            <input
              id={id}
              type="url"
              value={url}
              autoComplete="off"
              placeholder={hb.host ? T.savedReplace : "https://hc-ping.com/…"}
              onChange={(e) => setUrl(e.target.value)}
            />
          )}
        </Field>
        <Field label={T.failLink}>
          {(id) => (
            <span className="notify-inline">
              <input
                id={id}
                type="url"
                value={failUrl}
                autoComplete="off"
                placeholder={hb.fail_set && !clearFail ? T.savedReplace : "https://hc-ping.com/…/fail"}
                onChange={(e) => setFailUrl(e.target.value)}
              />
              {hb.fail_set && !clearFail && (
                <button
                  type="button"
                  className="link-button"
                  onClick={() => {
                    setClearFail(true);
                    setFailUrl("");
                  }}
                >
                  {T.clearFailLink}
                </button>
              )}
            </span>
          )}
        </Field>
        <div className="notify-line notify-line-flat">
          <b className="notify-line-label">{T.every}</b>
          <MiniStepper
            label={T.every}
            value={n.every_min}
            min={1}
            max={60}
            format={T.minutes}
            onChange={set("every_min")}
          />
        </div>
        <details className="notify-more">
          <summary>{T.moreOptions}</summary>
          <div className="stack-tight">
            <MoreLine label={T.timeout} hint={T.timeoutHint}>
              <MiniStepper
                label={T.timeout}
                value={n.timeout_s}
                min={1}
                max={60}
                format={T.seconds}
                onChange={set("timeout_s")}
              />
            </MoreLine>
            <MoreLine label={T.retries} hint={T.retriesHint}>
              <MiniStepper
                label={T.retries}
                value={n.retries}
                min={0}
                max={5}
                format={String}
                onChange={set("retries")}
              />
            </MoreLine>
            <MoreLine label={T.retryDelay} hint={T.retryDelayHint}>
              <MiniStepper
                label={T.retryDelay}
                value={n.retry_delay_s}
                min={1}
                max={300}
                step={n.retry_delay_s >= 60 ? 30 : 5}
                format={T.seconds}
                onChange={set("retry_delay_s")}
              />
            </MoreLine>
          </div>
        </details>
        <small className="muted small">{T.heartbeatNote}</small>
      </div>
    </Sheet>
  );
}

function HeartbeatStatus({ hb, tz }: { hb: HeartbeatView; tz: string }) {
  const r = lastResult(hb.status, true, tz);
  if (r.tone === "bad") return <span className="danger-text">{r.detail}</span>;
  return <>{hb.status.ok_at ? T.lastPingSub(whenText(hb.status.ok_at, tz)) : T.nothingYet}</>;
}

function MoreLine({ label, hint, children }: { label: string; hint: string; children: ReactNode }) {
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
