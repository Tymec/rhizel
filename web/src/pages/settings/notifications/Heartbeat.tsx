import type { HeartbeatInput, HeartbeatView } from "@rhizel/shared";
import { useState } from "react";
import { usePingHeartbeat, useSaveHeartbeat } from "../../../api/notifyQueries";
import { MiniStepper } from "../../../components/MiniStepper";
import { errorText } from "../../../components/SaveForm";
import { Sheet } from "../../../components/Sheet";
import { Switch } from "../../../components/Switch";
import { useToast } from "../../../components/Toast";
import { strings } from "../../../strings";
import { lastResult, whenText } from "../notifyWords";

import { ChannelRow, Field, GroupLabel, MoreLine } from "./parts";

const T = strings.notify;

export function Heartbeat({ hb, tz }: { hb: HeartbeatView; tz: string }) {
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

export function HeartbeatSheet({ hb, tz, onClose }: { hb: HeartbeatView; tz: string; onClose: () => void }) {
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
        <Field label={T.link} required={enabled && !hb.host}>
          {(id) => (
            <input
              id={id}
              type="url"
              value={url}
              autoComplete="off"
              aria-required={enabled && !hb.host ? true : undefined}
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

export function HeartbeatStatus({ hb, tz }: { hb: HeartbeatView; tz: string }) {
  const r = lastResult(hb.status, true, tz);
  if (r.tone === "bad") return <span className="danger-text">{r.detail}</span>;
  return <>{hb.status.ok_at ? T.lastPingSub(whenText(hb.status.ok_at, tz)) : T.nothingYet}</>;
}
