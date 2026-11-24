import { inQuietHours, SETTINGS_DEFAULTS } from "@rhizel/shared";
import { usePatchSettings, useSettings } from "../../api/careQueries";
import { useNotify } from "../../api/notifyQueries";
import { MiniStepper } from "../../components/MiniStepper";
import { errorText } from "../../components/SaveForm";
import { Skeleton } from "../../components/Skeleton";
import { Switch } from "../../components/Switch";
import { useToast } from "../../components/Toast";
import { strings } from "../../strings";

const T = strings.notify;

import { Devices } from "./notifications/Devices";
import { Heartbeat } from "./notifications/Heartbeat";
import { TimeField } from "./notifications/parts";
import { Services } from "./notifications/Services";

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
  if (!s) return settings.isError ? <p role="alert">{errorText(settings.error)}</p> : <Skeleton kind="rows" rows={3} />;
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
