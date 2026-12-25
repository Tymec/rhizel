import {
  CHEM_DEFAULT_S,
  CHEM_PRESETS_S,
  calibrationKind,
  type EntityView,
  type LightState,
  type NodeLightConfig,
  type NodeView,
  PORT_ENTITY,
  type QuietMode,
  SETTINGS_DEFAULTS,
  TDS_FACTOR_PRESETS,
} from "@rhizel/shared";
import { useEffect, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router";
import { useSettings } from "../api/careQueries";
import {
  useClearBad,
  useDetachNode,
  useIdentifyNode,
  useNode,
  useNodePhotos,
  useRemoveNode,
  useTestLight,
  useUpdateNode,
} from "../api/nodeQueries";
import { TextField } from "../components/fields";
import { GuidesRow } from "../components/guides/GuidesRow";
import { Icon } from "../components/icons";
import { Badge, TopBar } from "../components/kit";
import { AddNodeSheet } from "../components/nodes/AddNodeSheet";
import { AdoptSheet, VerifySheet } from "../components/nodes/AdoptSheet";
import { BindingsSheet } from "../components/nodes/BindingsSheet";
import { CalibrateSheet } from "../components/nodes/CalibrateSheet";
import { LiveDot } from "../components/nodes/NodeRow";
import {
  clock,
  dayRange,
  nodeName,
  roleWord,
  sensorName,
  sensorValue,
  statusText,
} from "../components/nodes/nodeWords";
import { PotGroup } from "../components/nodes/PotGroup";
import { WakeEvery } from "../components/nodes/WakeEvery";
import { OtherNames } from "../components/OtherNames";
import { PhotoStrip } from "../components/photos/PhotoStrip";
import { errorText, loadErrorText } from "../components/SaveForm";
import { Sheet } from "../components/Sheet";
import { Skeleton } from "../components/Skeleton";
import { Switch } from "../components/Switch";
import { safetyEventWords } from "../components/safety/eventWords";
import { AlertBanners } from "../components/sensors/AlertBanner";
import { ChartSheet } from "../components/sensors/ChartSheet";
import type { ChartSource } from "../components/sensors/ChartView";
import { TimeField } from "../components/TimeField";
import { useToast } from "../components/Toast";
import { aliasesChanged } from "../lib/aliases";
import { strings } from "../strings";
import { useWide } from "../useWide";
import { Nodes } from "./settings/Nodes";

const N = strings.nodes;

const P = N.page;
const LIGHT_LABELS: Record<LightState, string> = P.lightStates;

const isCalibratable = (e: EntityView): boolean => calibrationKind(e) !== null;

function calAgeText(e: EntityView): string | null {
  if (!isCalibratable(e)) return null;
  if (!e.calibration) return e.quality === "uncalibrated" ? P.uncalibrated : null;
  const days = Math.max(0, Math.floor((Date.now() - new Date(e.calibration.time).getTime()) / 86_400_000));
  const age = P.calibratedAgo(days);
  if (e.calibration.slope_pct !== null) return `${age} · ${Math.round(e.calibration.slope_pct)}%`;
  if (e.calibration.k_factor !== null) return `${age} · K ${e.calibration.k_factor.toFixed(2)}`;
  return age;
}

/** A node's page (M2 + M5b): status, light pill, sensors + calibration, node settings, calibrations history, actions. */
export function Node() {
  const { id = "" } = useParams();
  const wide = useWide();
  const body = <NodeBody id={id} />;
  if (!wide) return body;
  return (
    <div className="node-split">
      <div className="node-split-list stack">
        <h2 className="node-split-title">{N.title}</h2>
        <Nodes current={id} />
      </div>
      {body}
    </div>
  );
}

function NodeBody({ id }: { id: string }) {
  const node = useNode(id);
  const settings = useSettings().data;
  const tz = settings?.timezone ?? "UTC";
  const wide = useWide();
  return (
    <section className="page page-narrow stack node-page">
      <TopBar backTo="/settings/nodes" backLabel={N.title} title={node.data ? nodeName(node.data) : undefined} />
      {node.isPending ? (
        <Skeleton kind="rows" rows={4} />
      ) : node.isError ? (
        <p className="form-error" role="alert">
          {loadErrorText(node.error)}
        </p>
      ) : (
        <NodeDetail n={node.data} tz={tz} wide={wide} />
      )}
    </section>
  );
}

function NodeDetail({ n, tz, wide = false }: { n: NodeView; tz: string; wide?: boolean }) {
  const status = statusText(n, tz);
  const [searchParams, setSearchParams] = useSearchParams();
  const [sheet, setSheet] = useState<"adopt" | "bindings" | "verify" | "rename" | "remove" | "password" | null>(null);
  const [calEntity, setCalEntity] = useState<EntityView | null>(null);
  const [chart, setChart] = useState<ChartSource | null>(null);
  const [showAllCal, setShowAllCal] = useState(false);
  const photos = useNodePhotos(n.id);
  const detach = useDetachNode(n.id);
  const identify = useIdentifyNode(n.id);
  const settings = useSettings().data;
  const toast = useToast();

  // Open calibration sheet automatically when linked via ?calibrate=<entity_id> (from pen_mismatch toast, alert banner or a plant's moisture card)
  useEffect(() => {
    const target = searchParams.get("calibrate");
    if (!target) return;
    const found = n.entities.find((e) => !e.gone && e.id === target && isCalibratable(e));
    if (found) {
      setCalEntity(found);
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          next.delete("calibrate");
          return next;
        },
        { replace: true },
      );
    }
  }, [searchParams, n.entities, setSearchParams]);

  // "Set up" in the node list lands here with ?setup=1: open the setup sheet at once.
  useEffect(() => {
    if (searchParams.get("setup") === null) return;
    if (n.status === "waiting") setSheet("adopt");
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.delete("setup");
        return next;
      },
      { replace: true },
    );
  }, [searchParams, n.status, setSearchParams]);

  const sub = [
    n.id,
    roleWord(n.role),
    n.rack_name && P.rack(n.rack_name),
    n.system && `${N.onSystem} ${n.system.name}`,
  ].filter((x): x is string => Boolean(x));
  const next = clock(n.next_wake_at, tz);
  const colors = settings?.status_light_colors ?? SETTINGS_DEFAULTS.status_light_colors;
  const lightState: LightState = n.pot?.last_attention ?? n.light_state ?? "ok";
  const lightHex = colors[lightState];
  const liveEntities = n.entities.filter((e) => !e.gone);
  // A pot node's own ports are what setup is about; air, light, battery and the other sensors are optional.
  const portEntities: string[] = n.pot?.ports
    ? [n.pot.ports.a, n.pot.ports.b].filter((k) => k !== "none").map((k) => PORT_ENTITY[k as keyof typeof PORT_ENTITY])
    : [];
  const onlyOptionalUnbound =
    n.role === "pot" && Boolean(n.pot?.ports) && liveEntities.every((e) => e.bound || !portEntities.includes(e.id));
  const hasChem = liveEntities.some((e) => e.id === "ph" || e.id === "ec" || e.class === "ph" || e.class === "ec");
  const hasTds = liveEntities.some((e) => e.id === "ec" || e.id === "tds" || e.class === "ec" || e.class === "tds");

  const sensorsBlock = (
    <>
      <section aria-label={N.sensors} className="stack-tight">
        <div className="node-section-head">
          <h2 className="settings-group-title">{N.sensors}</h2>
          {n.status === "attached" && (
            <button type="button" className="link-button node-section-action" onClick={() => setSheet("bindings")}>
              {P.editBindings}
            </button>
          )}
        </div>
        <div className="kit-card">
          {liveEntities.map((e) => {
            const calAge = calAgeText(e);
            const unverifiedBinary = e.kind === "binary_sensor" && e.bound && !e.binding?.verified_at;
            const subParts = [
              e.bound ? (e.binding?.target_name ?? dayRange(e)) : N.notBound,
              e.bound && e.binding?.target_name && dayRange(e),
              calAge,
            ].filter(Boolean);
            const chartable = e.kind === "sensor" || e.kind === "binary_sensor";
            const showCal = isCalibratable(e) && n.status !== "removed";
            const openChart = () => setChart({ node_id: n.id, entity_id: e.id, label: sensorName(e), unit: e.unit });
            return (
              <div key={e.id} className="kit-row node-sensor-wrap">
                {chartable ? (
                  <button
                    type="button"
                    className="node-sensor-btn"
                    aria-label={strings.chart.open(sensorName(e))}
                    onClick={openChart}
                  >
                    <span className="kit-row-main">
                      <span className="kit-row-title">{sensorName(e)}</span>
                      <span className="kit-row-sub">{subParts.join(" · ")}</span>
                    </span>
                  </button>
                ) : (
                  <div className="node-sensor-btn">
                    <span className="kit-row-main">
                      <span className="kit-row-title">{sensorName(e)}</span>
                      <span className="kit-row-sub">{subParts.join(" · ")}</span>
                    </span>
                  </div>
                )}
                {(unverifiedBinary || showCal) && (
                  <span className="node-sensor-actions">
                    {unverifiedBinary && (
                      <button
                        type="button"
                        className="node-sensor-chip"
                        onClick={() => setSheet("verify")}
                        title={P.unverifiedHint}
                      >
                        {P.unverified}
                      </button>
                    )}
                    {showCal && (
                      <button type="button" className="button-outline node-cal-btn" onClick={() => setCalEntity(e)}>
                        {P.calibrate}
                      </button>
                    )}
                  </span>
                )}
                {chartable ? (
                  <button
                    type="button"
                    className="node-sensor-val-btn tabular node-sensor-val"
                    aria-hidden="true"
                    tabIndex={-1}
                    onClick={openChart}
                  >
                    {sensorValue(e)}
                  </button>
                ) : (
                  <b className="tabular node-sensor-val">{sensorValue(e)}</b>
                )}
              </div>
            );
          })}
        </div>
      </section>
      <ChartSheet source={chart} sub={nodeName(n)} onClose={() => setChart(null)} />
    </>
  );
  // Always there, with Photo in its heading (the page has no menu). A removed node keeps its photos, but takes no new ones.
  const live = n.status !== "removed";
  const photosBlock = (
    <PhotoStrip
      photos={photos.data}
      error={photos.error}
      ownerName={nodeName(n)}
      add={live ? { ownerType: "node", ownerId: n.id } : undefined}
      hideWhenEmpty={!live}
    />
  );
  const potBlock = (
    <>
      {n.pot && n.status !== "removed" && <PotGroup n={n} next={next} />}

      {!n.pot && n.power === "battery" && n.status !== "removed" && (
        <section aria-label={N.wakeEvery} className="stack-tight">
          <h2 className="settings-group-title">{N.wakeEvery}</h2>
          <WakeEvery id={n.id} value={n.report_s} />
          {n.config?.pending && <p className="notice-warn small">{next ? N.appliesAtWake(next) : N.appliesSoon}</p>}
          {n.config?.rejected && <p className="notice-warn small">{N.rejected(n.config.rejected.join(", "))}</p>}
        </section>
      )}
    </>
  );
  const settingsBlock = <>{n.status !== "removed" && <NodeSettingsCard n={n} hasChem={hasChem} hasTds={hasTds} />}</>;
  const calibrationsBlock = (
    <>
      {n.calibrations && n.calibrations.length > 0 && (
        <section aria-label={P.calibrations} className="stack-tight">
          <div className="node-section-head">
            <h2 className="settings-group-title">{P.calibrations}</h2>
            {n.calibrations.length > 5 && (
              <button
                type="button"
                className="link-button node-section-action"
                onClick={() => setShowAllCal((v) => !v)}
              >
                {showAllCal ? P.showLess : P.showAll(n.calibrations.length)}
              </button>
            )}
          </div>
          <div className="kit-card node-cal-list">
            {(showAllCal ? n.calibrations : n.calibrations.slice(0, 5)).map((c) => (
              <div key={c.id} className="node-cal-row">
                <span className="muted tabular node-cal-date">
                  {new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" }).format(
                    new Date(c.time),
                  )}
                </span>
                <span className="node-cal-meta tabular">
                  <b>{sensorName({ id: c.entity_id })}</b> · {P.points(c.points.length)}
                  {c.slope_pct !== null && ` · ${c.slope_pct.toFixed(1)}%`}
                  {c.k_factor !== null && ` · K ${c.k_factor.toFixed(2)}`}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}
    </>
  );
  const eventsBlock = (
    <>
      {n.events.length > 0 && (
        <section aria-label={N.recent} className="stack-tight">
          <h2 className="settings-group-title">{N.recent}</h2>
          <div className="kit-card node-events">
            {n.events.slice(0, 8).map((e) => (
              <div key={`${e.time}${e.type}${e.entity_id ?? ""}`} className="node-event">
                <span className="muted tabular">{clock(e.time, tz)}</span>
                <span>{N.events[e.type] ?? safetyEventWords(e) ?? N.unknownSensor(e.type)}</span>
              </div>
            ))}
          </div>
        </section>
      )}
    </>
  );
  const badBlock = <>{n.bad.count > 0 && <BadMessages n={n} tz={tz} />}</>;
  const actionsBlock = (
    <>
      {n.status !== "removed" && (
        <div className="kit-card">
          {n.status === "waiting" && (
            <button type="button" className="kit-row" onClick={() => setSheet("adopt")}>
              <span className="kit-row-main kit-row-title">{P.setUp}</span>
              <Icon name="forward" size={16} className="kit-row-chevron" />
            </button>
          )}
          <button type="button" className="kit-row" onClick={() => setSheet("rename")}>
            <span className="kit-row-main kit-row-title">{N.rename}</span>
            <Icon name="forward" size={16} className="kit-row-chevron" />
          </button>
          {n.status === "attached" && (
            <button
              type="button"
              className="kit-row"
              disabled={detach.isPending}
              onClick={() =>
                detach.mutate(undefined, {
                  onSuccess: () => toast.show(N.detached),
                  onError: (err) => toast.show(errorText(err)),
                })
              }
            >
              <span className="kit-row-main kit-row-title">{N.detach}</span>
            </button>
          )}
          <button type="button" className="kit-row" onClick={() => setSheet("password")}>
            <span className="kit-row-main kit-row-title">{N.add.newPassword}</span>
            <Icon name="forward" size={16} className="kit-row-chevron" />
          </button>
          <button type="button" className="kit-row danger-text" onClick={() => setSheet("remove")}>
            <span className="kit-row-main kit-row-title">{N.remove}</span>
          </button>
        </div>
      )}
      {(n.fw || n.hw) && <p className="muted small">{N.firmware(n.fw, n.hw)}</p>}
    </>
  );
  const guides = <GuidesRow type="node" id={n.id} name={nodeName(n)} />;
  return (
    <>
      <header className="page-head">
        <div className="page-head-main">
          <div className="species-head-title">
            <h1>{nodeName(n)}</h1>
            {n.simulated && <Badge tone="plain">{N.simulated}</Badge>}
          </div>
          {/* Each piece wraps whole with its dot, so a phone never starts a line with a dot or splits a name. */}
          <p className="muted small node-sub">
            {sub.map((part, i) => (
              <span key={part}>{i < sub.length - 1 ? `${part} · ` : part}</span>
            ))}
          </p>
        </div>
        {n.status !== "removed" && n.liveness === "online" && (
          <div className="page-head-actions">
            <button
              type="button"
              className="button-outline node-blink-btn"
              disabled={identify.isPending}
              onClick={() =>
                identify.mutate(10, {
                  onSuccess: () => toast.show(P.blinking),
                  onError: (err) => toast.show(errorText(err)),
                })
              }
            >
              {P.blink}
            </button>
          </div>
        )}
      </header>

      <div className="kit-card node-status">
        <div className="node-status-head">
          <LiveDot liveness={n.liveness} />
          <span className="kit-row-main">
            <span className="kit-row-title">{status.title}</span>
            {status.sub && <span className="kit-row-sub">{status.sub}</span>}
          </span>
        </div>

        {n.status !== "removed" && (
          <div className="node-status-pills">
            <span className="node-light-pill small">
              <span
                className="node-color-dot"
                style={{ backgroundColor: lightHex === "#000000" ? "transparent" : lightHex }}
                data-off={lightHex === "#000000" ? "true" : "false"}
              />
              <span>
                {P.light(LIGHT_LABELS[lightState])}
                {n.light_config?.enabled === false
                  ? ` · ${P.lightDisabled}`
                  : n.effective_quiet_hours
                    ? ` · ${P.lightQuiet(n.effective_quiet_hours.from, n.effective_quiet_hours.to)}`
                    : ""}
              </span>
            </span>
            {n.config && (
              <Badge tone={n.config.rejected ? "warn" : n.config.pending ? "plain" : "ok"}>
                {n.config.rejected ? P.configRejected : n.config.pending ? P.syncPending : P.synced}
              </Badge>
            )}
          </div>
        )}

        {(n.battery_pct !== null || n.last_seen_at) && (
          <dl className="node-facts">
            {n.battery_pct !== null && (
              <div>
                <dt>{N.battery}</dt>
                <dd>
                  <b>{Math.round(n.battery_pct)} %</b>
                  {n.battery_volts !== null && <span className="muted small">{n.battery_volts.toFixed(2)} V</span>}
                </dd>
              </div>
            )}
            {n.last_seen_at && (
              <div>
                <dt>{N.lastOnline}</dt>
                <dd>
                  <b>{clock(n.last_seen_at, tz)}</b>
                </dd>
              </div>
            )}
          </dl>
        )}
      </div>

      {n.has_unbound &&
        n.status === "attached" &&
        (onlyOptionalUnbound ? (
          <p className="muted small">{P.optionalUnbound}</p>
        ) : (
          <div className="notice-warn node-unbound-bar">
            <span className="small">{P.newUnbound}</span>
            <button type="button" className="button-soft" onClick={() => setSheet("bindings")}>
              {P.editBindings}
            </button>
          </div>
        ))}

      {n.status !== "removed" && <AlertBanners nodeId={n.id} />}

      {wide ? (
        <div className="node-cols">
          <div className="node-col stack">
            {sensorsBlock}
            {photosBlock}
            {settingsBlock}
            {eventsBlock}
            {guides}
          </div>
          <div className="node-col stack">
            {potBlock}
            {calibrationsBlock}
            {badBlock}
            {actionsBlock}
          </div>
        </div>
      ) : (
        <>
          {sensorsBlock}
          {photosBlock}
          {potBlock}
          {settingsBlock}
          {calibrationsBlock}
          {eventsBlock}
          {badBlock}
          {actionsBlock}
          {guides}
        </>
      )}

      {sheet === "adopt" && <AdoptSheet node={n} onClose={() => setSheet(null)} />}
      {sheet === "bindings" && <BindingsSheet node={n} onClose={() => setSheet(null)} />}
      {sheet === "verify" && <VerifySheet node={n} onClose={() => setSheet(null)} />}
      {calEntity && <CalibrateSheet node={n} entity={calEntity} onClose={() => setCalEntity(null)} />}
      {sheet === "rename" && <RenameSheet n={n} onClose={() => setSheet(null)} />}
      {sheet === "remove" && <RemoveSheet n={n} onClose={() => setSheet(null)} />}
      {sheet === "password" && <AddNodeSheet node={n} onClose={() => setSheet(null)} />}
    </>
  );
}

function NodeSettingsCard({ n, hasChem, hasTds }: { n: NodeView; hasChem: boolean; hasTds: boolean }) {
  const update = useUpdateNode(n.id);
  const testLight = useTestLight(n.id);
  const toast = useToast();
  const cfg: NodeLightConfig = n.light_config ?? {};
  const lightEnabled = cfg.enabled ?? true;
  const quietMode: QuietMode = cfg.quiet_mode ?? "inherit";
  const [customFrom, setCustomFrom] = useState(cfg.quiet_from ?? "22:00");
  const [customTo, setCustomTo] = useState(cfg.quiet_to ?? "07:00");

  useEffect(() => {
    setCustomFrom(n.light_config?.quiet_from ?? "22:00");
    setCustomTo(n.light_config?.quiet_to ?? "07:00");
  }, [n.light_config?.quiet_from, n.light_config?.quiet_to]);

  const saveLight = (patch: Partial<NodeLightConfig>) => {
    update.mutate({ light_config: { ...cfg, ...patch } }, { onError: (err) => toast.show(errorText(err)) });
  };

  return (
    <section aria-label={P.settings} className="stack-tight">
      <h2 className="settings-group-title">{P.settings}</h2>
      <div className="kit-card node-settings-card">
        {hasChem && (
          <div className="node-setting-block">
            <span className="kit-row-title">{P.chemInterval}</span>
            <div className="chip-row">
              {CHEM_PRESETS_S.map((s) => {
                const active = (n.chem_s ?? CHEM_DEFAULT_S) === s;
                return (
                  <button
                    key={s}
                    type="button"
                    className="chip-button"
                    aria-pressed={active}
                    disabled={update.isPending}
                    onClick={() => update.mutate({ chem_s: s }, { onError: (err) => toast.show(errorText(err)) })}
                  >
                    {s < 60 ? `${s} s` : `${s / 60} min`}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {hasTds && (
          <div className="node-setting-block">
            <span className="kit-row-title">{P.tdsFactor}</span>
            <div className="chip-row">
              <button
                type="button"
                className="chip-button"
                aria-pressed={n.tds_factor === null || n.tds_factor === undefined}
                disabled={update.isPending}
                onClick={() => update.mutate({ tds_factor: null }, { onError: (err) => toast.show(errorText(err)) })}
              >
                {P.global}
              </button>
              {TDS_FACTOR_PRESETS.map((f) => (
                <button
                  key={f}
                  type="button"
                  className="chip-button"
                  aria-pressed={n.tds_factor === f}
                  disabled={update.isPending}
                  onClick={() => update.mutate({ tds_factor: f }, { onError: (err) => toast.show(errorText(err)) })}
                >
                  {f}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="node-setting-row">
          <span className="kit-row-main">
            <span className="kit-row-title">{P.statusLight}</span>
            <span className="kit-row-sub">{P.statusLightHint}</span>
          </span>
          <Switch
            on={lightEnabled}
            disabled={update.isPending}
            onChange={(enabled) => saveLight({ enabled })}
            label={P.statusLight}
          />
        </div>

        <div className="node-setting-block">
          <span className="kit-row-title">{P.quietHours}</span>
          <div className="node-quiet-controls">
            <div className="chip-row">
              {(["inherit", "off", "custom"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  className="chip-button"
                  aria-pressed={quietMode === m}
                  disabled={update.isPending}
                  onClick={() =>
                    saveLight({
                      quiet_mode: m,
                      ...(m === "custom" && { quiet_from: customFrom, quiet_to: customTo }),
                    })
                  }
                >
                  {m === "inherit" ? P.global : m === "off" ? P.quietOff : P.quietCustom}
                </button>
              ))}
            </div>
            {quietMode === "custom" && (
              <div className="node-time-range">
                <TimeField
                  label={P.quietFrom}
                  value={customFrom}
                  onSave={(v) => {
                    setCustomFrom(v);
                    saveLight({ quiet_mode: "custom", quiet_from: v, quiet_to: customTo });
                  }}
                />
                <span className="muted" aria-hidden="true">
                  –
                </span>
                <TimeField
                  label={P.quietTo}
                  value={customTo}
                  onSave={(v) => {
                    setCustomTo(v);
                    saveLight({ quiet_mode: "custom", quiet_from: customFrom, quiet_to: v });
                  }}
                />
              </div>
            )}
          </div>
        </div>

        {n.liveness === "online" && (
          <div className="node-setting-block">
            <span className="kit-row-title">{P.testLight}</span>
            <div className="chip-row">
              {(["ok", "attention", "warn", "critical"] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  className="button-outline node-test-light-btn"
                  disabled={testLight.isPending}
                  onClick={() =>
                    testLight.mutate(
                      { state: st, seconds: 5 },
                      {
                        onSuccess: () => toast.show(P.showingLight(LIGHT_LABELS[st])),
                        onError: (err) => toast.show(errorText(err)),
                      },
                    )
                  }
                >
                  {LIGHT_LABELS[st]}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

function BadMessages({ n, tz }: { n: NodeView; tz: string }) {
  const clear = useClearBad(n.id);
  const last = n.bad.last;
  const suffix = last?.topic.split("/").slice(2).join("/");
  return (
    <section aria-label={N.badTitle(n.bad.count)} className="notice-warn node-bad">
      <div className="node-bad-head">
        <b>{N.badTitle(n.bad.count)}</b>
        <button
          type="button"
          className="button-soft"
          disabled={clear.isPending}
          onClick={() => clear.mutate(undefined)}
        >
          {N.clear}
        </button>
      </div>
      {last && (
        <>
          <span className="small">
            {N.badLast(clock(last.at, tz) ?? "")} <code>{suffix}</code>
          </span>
          <code className="small">{last.error}</code>
        </>
      )}
    </section>
  );
}

// Exported for tests.
export function RenameSheet({ n, onClose }: { n: NodeView; onClose: () => void }) {
  const update = useUpdateNode(n.id);
  const toast = useToast();
  const [name, setName] = useState(n.name ?? "");
  const [aliases, setAliases] = useState(n.aliases);
  return (
    <Sheet
      open
      title={N.rename}
      onClose={onClose}
      footer={
        <button
          type="button"
          className="button-main"
          disabled={!name.trim() || update.isPending}
          onClick={() =>
            update.mutate(
              { name: name.trim(), ...(aliasesChanged(n.aliases, aliases) ? { aliases } : {}) },
              { onSuccess: onClose, onError: (err) => toast.show(errorText(err)) },
            )
          }
        >
          {N.save}
        </button>
      }
    >
      <TextField label={N.name} required value={name} onChange={setName} />
      <OtherNames value={aliases} onChange={setAliases} ownName={name} />
    </Sheet>
  );
}

function RemoveSheet({ n, onClose }: { n: NodeView; onClose: () => void }) {
  const remove = useRemoveNode(n.id);
  const toast = useToast();
  const navigate = useNavigate();
  return (
    <Sheet
      open
      title={N.remove}
      sub={nodeName(n)}
      onClose={onClose}
      footer={
        <button
          type="button"
          className="button-danger"
          disabled={remove.isPending}
          onClick={() =>
            remove.mutate(undefined, {
              onSuccess: () => {
                toast.show(N.removed);
                navigate("/settings/nodes");
              },
              onError: (err) => toast.show(errorText(err)),
            })
          }
        >
          {N.removeConfirm}
        </button>
      }
    >
      <p className="muted">{N.removeHint}</p>
    </Sheet>
  );
}
