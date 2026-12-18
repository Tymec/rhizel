import {
  EXT_MESSAGES,
  EXT_METRIC_INFO,
  EXT_OFF_WORDS,
  EXT_ON_WORDS,
  EXT_STALE_DEFAULT_S,
  EXT_STALE_RANGE_S,
  type ExtBrowseTopicView,
  type ExtDeviceInput,
  type ExtDeviceView,
  type ExtLeaf,
  type ExtMessageView,
  type ExtTargetType,
  underPrefix,
  validateExtTopic,
} from "@rhizel/shared";
import { useState } from "react";
import { ApiRequestError } from "../../api/client";
import { useCreateDevice, useDeleteDevice, useExternal, usePatchDevice, usePeek } from "../../api/externalQueries";
import { strings } from "../../strings";
import { Fold } from "../Fold";
import { num, TextField } from "../fields";
import { Icon } from "../icons";
import { errorText } from "../SaveForm";
import { Sheet } from "../Sheet";
import { Switch } from "../Switch";
import { useToast } from "../Toast";
import { agoText, metricText } from "./externalWords";
import { type DraftReading, ReadingSheet } from "./ReadingSheet";
import { browsedMessage, TopicBrowser } from "./TopicBrowser";

const X = strings.external;
const D = X.device;
const R = X.reading;

let keySeq = 0;
const newKey = () => `r${++keySeq}`;

const words = (s: string) =>
  s
    .split(",")
    .map((w) => w.trim())
    .filter(Boolean);

const leafText = (v: ExtLeaf["value"]) => (typeof v === "boolean" ? (v ? X.onOff.on : X.onOff.off) : String(v));

function toDraft(r: ExtDeviceView["readings"][number]): DraftReading {
  return {
    key: newKey(),
    id: r.id,
    path: r.path,
    metric: r.metric,
    place: r.target_type && r.target_id ? { type: r.target_type, id: r.target_id, name: r.target_name ?? "" } : null,
    scale: r.scale,
    offset: r.offset,
    alert_min: r.alert_min,
    alert_max: r.alert_max,
    shown: r.last_value === null ? null : metricText(r.metric, r.last_value),
  };
}

/** Add or edit a device: its topic, what it last said, and which values to read and where they go. */
export function DeviceSheet({ device, onClose }: { device: ExtDeviceView | null; onClose: () => void }) {
  const toast = useToast();
  const ext = useExternal();
  const create = useCreateDevice();
  const patch = usePatchDevice(device?.id ?? "");
  const remove = useDeleteDevice(device?.id ?? "");
  const peek = usePeek();

  const [name, setName] = useState(device?.name ?? "");
  const [topic, setTopic] = useState(device?.topic ?? "");
  const [enabled, setEnabled] = useState(device?.enabled ?? true);
  const savedStaleS = device?.stale_after_s ?? EXT_STALE_DEFAULT_S;
  // Shown to two decimals (300 s is 0.08 h, not 0.0833…); left alone, it saves the exact seconds it had.
  const savedHours = String(Math.round(savedStaleS / 36) / 100);
  const [hours, setHours] = useState(savedHours);
  const [onWords, setOnWords] = useState((device?.on_words ?? [...EXT_ON_WORDS]).join(", "));
  const [offWords, setOffWords] = useState((device?.off_words ?? [...EXT_OFF_WORDS]).join(", "));
  const [readings, setReadings] = useState<DraftReading[]>(() => (device?.readings ?? []).map(toDraft));
  const [editing, setEditing] = useState<{ draft: DraftReading; isNew: boolean } | null>(null);
  const [message, setMessage] = useState<ExtMessageView | null>(null);
  /** The message is the topic browser's: its values only, not the whole message. */
  const [browsed, setBrowsed] = useState(false);
  const [browsing, setBrowsing] = useState(false);
  const [heard, setHeard] = useState<"none" | "silent" | null>(null);
  const [listenError, setListenError] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const topicError = topic.trim() === "" ? null : validateExtTopic(topic.trim());
  const staleS = hours === savedHours ? savedStaleS : Math.round((num(hours) ?? Number.NaN) * 3600);
  const staleOk = staleS >= EXT_STALE_RANGE_S[0] && staleS <= EXT_STALE_RANGE_S[1];
  const prefixes = (ext.data?.logins ?? []).flatMap((l) => l.prefixes);
  const covered = underPrefix(topic.trim(), prefixes);
  const onList = words(onWords);
  const offList = words(offWords);
  const wordsOk = onList.length > 0 && offList.length > 0;
  const canSave = name.trim() !== "" && topic.trim() !== "" && !topicError && staleOk && wordsOk;
  const busy = create.isPending || patch.isPending;

  const listen = () => {
    setListenError(null);
    setHeard(null);
    peek.mutate(
      { topic: topic.trim(), wait_s: 10 },
      {
        onSuccess: (r) => {
          // A listen that hears nothing keeps what the browser heard.
          if (r.message || !browsed) {
            setMessage(r.message);
            setBrowsed(false);
          }
          setHeard(r.message || browsed ? null : "none");
        },
        onError: (err) => {
          if (!browsed) setMessage(null);
          setListenError(
            err instanceof ApiRequestError && err.status === 429
              ? D.rateLimited
              : err instanceof ApiRequestError && err.status === 503
                ? D.noBrokerPeek
                : errorText(err),
          );
        },
      },
    );
  };

  const openLeaf = (leaf: ExtLeaf) => {
    const have = readings.find((r) => r.path === leaf.path);
    if (have) return setEditing({ draft: have, isNew: false });
    setEditing({
      draft: {
        key: newKey(),
        path: leaf.path,
        metric: leaf.metric,
        place: null,
        scale: 1,
        offset: 0,
        alert_min: null,
        alert_max: null,
        shown: null,
      },
      isNew: true,
    });
  };

  const source = (): { topic: string } | { payload: string } =>
    message && ((browsed && message.text !== "") || message.size <= message.text.length)
      ? { payload: message.text }
      : { topic: topic.trim() };

  const pickTopic = (t: ExtBrowseTopicView) => {
    setTopic(t.topic);
    setMessage(browsedMessage(t));
    setBrowsed(true);
    setHeard(null);
    setListenError(null);
    setBrowsing(false);
  };

  const save = () => {
    setError(null);
    if (!canSave) return;
    const body: ExtDeviceInput = {
      name: name.trim(),
      topic: topic.trim(),
      enabled,
      stale_after_s: staleS,
      on_words: onList,
      off_words: offList,
      readings: readings.map((r) => ({
        ...(r.id ? { id: r.id } : {}),
        path: r.path,
        metric: r.metric!,
        target_type: (r.place?.type ?? null) as ExtTargetType | null,
        target_id: r.place?.id ?? null,
        scale: r.scale,
        offset: r.offset,
        alert_min: r.alert_min,
        alert_max: r.alert_max,
      })),
    };
    const done = {
      onSuccess: () => {
        toast.show(D.saved);
        onClose();
      },
      onError: (err: unknown) => setError(errorText(err)),
    };
    if (device) patch.mutate(body, done);
    else create.mutate(body, done);
  };

  const del = () =>
    remove.mutate(undefined, {
      onSuccess: () => {
        toast.show(D.deleted);
        onClose();
      },
      onError: (err) => setError(errorText(err)),
    });

  const leaves = message?.values ?? [];
  const rowOf = (r: DraftReading) => ({
    where: r.place?.name || X.page.notPlaced,
    warn:
      r.alert_min !== null || r.alert_max !== null
        ? R.rowWarn(r.alert_min, r.alert_max, r.metric ? EXT_METRIC_INFO[r.metric].unit : "")
        : null,
  });

  return (
    <>
      <Sheet
        open
        size="wide"
        title={device ? device.name : D.addTitle}
        sub={device ? <code>{device.topic}</code> : D.addSub}
        onClose={onClose}
        footer={
          <button type="button" className="button-main" disabled={!canSave || busy} onClick={save}>
            {D.save}
          </button>
        }
      >
        <div className="ext-device-form">
          <div className="stack">
            <TextField label={D.name} required value={name} onChange={setName} maxLength={80} focusFirst={!device} />
            <TextField
              label={D.topic}
              className="ext-mono"
              required
              value={topic}
              onChange={(v) => {
                setTopic(v);
                setMessage(null);
                setBrowsed(false);
                setHeard(null);
                setListenError(null);
              }}
              invalid={topicError !== null}
              hint={topicError ? EXT_MESSAGES.topic[topicError] : D.topicHint}
            />
            <button type="button" className="button-soft ext-browse-open" onClick={() => setBrowsing(true)}>
              {D.browse}
            </button>
            {topic.trim() !== "" && !topicError && ext.data && !covered && (
              <p className="notice-warn small">{D.noLogin(topic.trim())}</p>
            )}
            <div className="ext-last" aria-live="polite">
              <div className="ext-last-head">
                <b>{D.lastMessage}</b>
                {message?.received_at && (
                  <span className="muted small tabular">
                    {message.retained ? D.retained(agoText(message.received_at)) : D.live(agoText(message.received_at))}
                  </span>
                )}
              </div>
              {message && browsed ? (
                <p className="muted small">{D.browsedNote}</p>
              ) : message ? (
                <pre className="ext-payload">{message.text}</pre>
              ) : heard === "none" ? (
                <p className="notice-warn small">
                  {D.nothingYet} {D.nothingYetHelp}
                </p>
              ) : listenError ? (
                <p className="form-error" role="alert">
                  {listenError}
                </p>
              ) : (
                <p className="muted small">{peek.isPending ? D.listening : D.notListened}</p>
              )}
              {message && !message.json && <p className="muted small">{D.notJson}</p>}
              <button
                type="button"
                className="button-soft ext-listen"
                disabled={!topic.trim() || !!topicError || peek.isPending}
                onClick={listen}
              >
                {peek.isPending ? D.listening : message || heard ? D.listenAgain : D.listen}
              </button>
            </div>
          </div>
          <div className="stack">
            {(message || readings.length === 0) && (
              <div className="ext-pick">
                <b>{D.pick}</b>
                {leaves.length === 0 ? (
                  <p className="muted small">{message ? D.noValues : D.noReadings}</p>
                ) : (
                  <ul className="ext-grid">
                    {leaves.map((l) => {
                      const has = readings.some((r) => r.path === l.path);
                      return (
                        <li key={l.path || "whole"}>
                          <button
                            type="button"
                            className="ext-leaf"
                            aria-label={has ? l.path || D.pickAll : D.addLabel(l.path || D.pickAll)}
                            onClick={() => openLeaf(l)}
                          >
                            {l.path ? (
                              <code className="ellipsis">{l.path}</code>
                            ) : (
                              <span className="ellipsis">{D.pickAll}</span>
                            )}
                            <span className="tabular ext-leaf-val">{leafText(l.value)}</span>
                            <span className="ext-leaf-act">
                              {has ? `✓ ${l.metric ? X.metricShort[l.metric] : D.added}` : `+ ${D.add}`}
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            )}
            <div className="stack-tight">
              <b>{D.readings}</b>
              {readings.length === 0 ? (
                <p className="muted small">{D.noReadings}</p>
              ) : (
                <div className="kit-card">
                  {readings.map((r) => {
                    const row = rowOf(r);
                    return (
                      <button
                        key={r.key}
                        type="button"
                        className="kit-row"
                        onClick={() => setEditing({ draft: r, isNew: false })}
                      >
                        <span className="kit-row-main">
                          <span className="kit-row-title ellipsis">
                            {r.metric ? X.metrics[r.metric] : r.path || D.pickAll}
                          </span>
                          <span className="kit-row-sub ellipsis">
                            <code>{r.path || D.pickAll}</code>
                            {R.rowTo(row.where)}
                            {row.warn ? ` · ${row.warn}` : ""}
                          </span>
                        </span>
                        {r.shown && <span className="ext-row-val tabular">{r.shown}</span>}
                        <Icon name="forward" size={18} />
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
            <Fold label={D.more} meta={D.moreMeta(`${hours} h`, onList.join("/"), offList.join("/"), enabled)}>
              <div className="stack">
                <TextField
                  label={D.quietAfter}
                  inputMode="decimal"
                  unit={D.quietAfterUnit}
                  value={hours}
                  onChange={setHours}
                  invalid={!staleOk}
                  hint={D.quietAfterHint}
                />
                <TextField label={D.onWords} value={onWords} onChange={setOnWords} />
                <TextField label={D.offWords} value={offWords} onChange={setOffWords} hint={D.wordsHint} />
                <div className="switch-row">
                  <span>
                    <b>{D.enabled}</b>
                    <br />
                    <small className="muted">{D.enabledHint}</small>
                  </span>
                  <Switch label={D.enabled} on={enabled} onChange={setEnabled} />
                </div>
              </div>
            </Fold>
            {device && device.bad_count > 0 && (
              <p className="notice-warn small">
                {D.couldntRead(device.bad_count, device.last_error_at ? agoText(device.last_error_at) : "")}
                {device.last_error ? ` ${D.lastError(device.last_error)}` : ""}
              </p>
            )}
            {asking && (
              <div className="notice-warn stack-tight" role="alert">
                <b>{D.deleteAsk}</b>
                <span className="small">{D.deleteHint}</span>
                <div className="row-actions">
                  <button type="button" className="button-soft" onClick={() => setAsking(false)}>
                    {D.cancel}
                  </button>
                  <button type="button" className="button-danger" disabled={remove.isPending} onClick={del}>
                    {D.deleteConfirm}
                  </button>
                </div>
              </div>
            )}
            {error && (
              <p className="form-error" role="alert">
                {error}
              </p>
            )}
            {device && !asking && (
              <button type="button" className="link-button danger-text sheet-remove" onClick={() => setAsking(true)}>
                {D.delete}
              </button>
            )}
          </div>
        </div>
      </Sheet>
      {browsing && (
        <TopicBrowser
          logins={ext.data?.logins ?? []}
          topic={topic.trim()}
          deviceId={device?.id ?? null}
          onPick={pickTopic}
          onClose={() => setBrowsing(false)}
        />
      )}
      {editing && (
        <ReadingSheet
          reading={editing.draft}
          deviceName={name.trim() || D.addTitle}
          source={source()}
          words={{ on: onList, off: offList }}
          onClose={() => setEditing(null)}
          onRemove={
            editing.isNew
              ? undefined
              : () => {
                  setReadings((rs) => rs.filter((r) => r.key !== editing.draft.key));
                  setEditing(null);
                }
          }
          onDone={(r) => {
            setReadings((rs) => (editing.isNew ? [...rs, r] : rs.map((x) => (x.key === r.key ? r : x))));
            setEditing(null);
          }}
        />
      )}
    </>
  );
}
