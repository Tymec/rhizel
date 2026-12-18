import type { ExtDeviceView, ExtLoginView } from "@rhizel/shared";
import { useState } from "react";
import { useExternal } from "../../api/externalQueries";
import { DeviceSheet } from "../../components/external/DeviceSheet";
import { deviceSub, statusText } from "../../components/external/externalWords";
import { LoginSheet } from "../../components/external/LoginSheet";
import { Icon } from "../../components/icons";
import { loadErrorText } from "../../components/SaveForm";
import { Skeleton } from "../../components/Skeleton";
import { strings } from "../../strings";

const X = strings.external;
const P = X.page;

const dotOf = (s: ExtDeviceView["status"]) => (s === "fresh" ? "ok" : s === "stale" ? "warn" : s);

/** Settings › External devices: the devices that publish to the broker, and the logins they use. */
export function ExternalDevices() {
  const q = useExternal();
  const [device, setDevice] = useState<ExtDeviceView | "new" | null>(null);
  const [login, setLogin] = useState<ExtLoginView | "new" | null>(null);
  if (q.isError && !q.data)
    return (
      <p className="form-error" role="alert">
        {loadErrorText(q.error)}
      </p>
    );
  if (!q.data) return <Skeleton kind="rows" rows={3} />;
  const { broker, devices, logins } = q.data;
  if (!broker.configured)
    return (
      <div className="kit-card kit-card-pad ext-nobroker">
        <b>{P.noBrokerTitle}</b>
        <p className="muted small">{P.noBroker}</p>
        <a
          className="button-soft"
          href="https://github.com/Tymec/rhizel/blob/main/deploy/README.md"
          target="_blank"
          rel="noreferrer"
        >
          {P.howToSetUp}
        </a>
      </div>
    );
  const address = broker.host ? `${broker.host}${broker.port ? `:${broker.port}` : ""}` : null;
  return (
    <div className="ext-page">
      <div className="ext-head">
        <p className="muted settings-intro">{address ? P.subBroker(address) : P.sub}</p>
        <button type="button" className="link-button settings-add" onClick={() => setDevice("new")}>
          <Icon name="plus" size={16} />
          {P.addDevice}
        </button>
      </div>
      {!broker.connected && (
        <p role="status" className="notice-warn">
          {P.brokerDown}
        </p>
      )}
      <div className="ext-cols">
        <section aria-label={P.devices} className="stack-tight">
          <h2 className="settings-group-title">{P.devices}</h2>
          {devices.length === 0 ? (
            <div className="ext-empty" data-testid="no-devices">
              <p className="muted">{logins.length === 0 ? P.noDevices : P.noDevicesWithLogin}</p>
              <button
                type="button"
                className="button-soft"
                onClick={() => (logins.length === 0 ? setLogin("new") : setDevice("new"))}
              >
                {logins.length === 0 ? P.addLogin : P.addDevice}
              </button>
            </div>
          ) : (
            <div className="kit-card">
              {devices.map((d) => (
                <DeviceRow key={d.id} d={d} onOpen={() => setDevice(d)} />
              ))}
            </div>
          )}
        </section>
        <section aria-label={P.logins} className="stack-tight">
          <div className="ext-section-head">
            <h2 className="settings-group-title">{P.logins}</h2>
            <button type="button" className="link-button" onClick={() => setLogin("new")}>
              {P.addLogin}
            </button>
          </div>
          {logins.length === 0 ? (
            <div className="ext-empty">
              <p className="muted">{P.noLogins}</p>
            </div>
          ) : (
            <div className="kit-card">
              {logins.map((l) => (
                <LoginRow key={l.id} l={l} onOpen={() => setLogin(l)} />
              ))}
            </div>
          )}
          <p className="muted small ext-note ext-note-wide">{P.loginsNote}</p>
        </section>
      </div>
      <p className="muted small ext-note">{P.footnote}</p>
      {device && <DeviceSheet device={device === "new" ? null : device} onClose={() => setDevice(null)} />}
      {login && <LoginSheet login={login === "new" ? null : login} onClose={() => setLogin(null)} />}
    </div>
  );
}

function DeviceRow({ d, onOpen }: { d: ExtDeviceView; onOpen: () => void }) {
  return (
    <button type="button" className="kit-row ext-device" onClick={onOpen} aria-label={d.name}>
      <span className={`ext-dot ext-dot-${dotOf(d.status)}`} aria-hidden="true" />
      <span className="kit-row-main">
        <span className="ext-line">
          <span className="kit-row-title ellipsis">{d.name}</span>
          <span className="ext-age tabular">{statusText(d)}</span>
        </span>
        <span className="kit-row-sub ellipsis">{deviceSub(d)}</span>
        {d.bad_count > 0 && (
          <span className="kit-row-sub ext-warn">
            {P.couldntRead(d.bad_count)}
            {d.last_error ? ` · ${d.last_error}` : ""}
          </span>
        )}
      </span>
      <Icon name="forward" size={18} />
    </button>
  );
}

function LoginRow({ l, onOpen }: { l: ExtLoginView; onOpen: () => void }) {
  const held = (l as ExtLoginView & { held_elsewhere?: boolean }).held_elsewhere;
  return (
    <button type="button" className="kit-row ext-login" onClick={onOpen} aria-label={l.name}>
      <span className="kit-row-main">
        <span className="kit-row-title ellipsis">{l.name}</span>
        <span className="kit-row-sub ellipsis">
          <code>{l.username}</code> ·{" "}
          {l.prefixes.length === 1 ? <code>{l.prefixes[0]}/#</code> : P.threePrefixes(l.prefixes.length)}
        </span>
        {l.needs_password && <span className="kit-row-sub ext-warn">{P.needsPassword}</span>}
        {held && <span className="kit-row-sub ext-warn">{P.heldElsewhere}</span>}
      </span>
      <Icon name="forward" size={18} />
    </button>
  );
}

/** The phone Settings list and the wide side nav link here while the Sensor nodes extra is on and a broker is set up. */
export const DEVICES_PATH = "/settings/devices";
