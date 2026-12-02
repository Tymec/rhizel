import { type LightState, SETTINGS_DEFAULTS, TDS_FACTOR_PRESETS } from "@rhizel/shared";
import { useState } from "react";
import { usePatchSettings, useSettings } from "../../api/careQueries";
import { useBroker, useNodes } from "../../api/nodeQueries";
import { Icon } from "../../components/icons";
import { EmptyBox } from "../../components/kit";
import { AddNodeSheet } from "../../components/nodes/AddNodeSheet";
import { NodeRow } from "../../components/nodes/NodeRow";
import { nodeName } from "../../components/nodes/nodeWords";
import { errorText } from "../../components/SaveForm";
import { Skeleton } from "../../components/Skeleton";
import { Switch } from "../../components/Switch";
import { TimeField } from "../../components/TimeField";
import { useToast } from "../../components/Toast";
import { strings } from "../../strings";

const N = strings.nodes;

const SWATCHES = [
  { label: "Off", hex: "#000000" },
  { label: "Green", hex: "#22c55e" },
  { label: "Blue", hex: "#3b82f6" },
  { label: "Amber", hex: "#f59e0b" },
  { label: "Red", hex: "#ef4444" },
  { label: "Cyan", hex: "#06b6d4" },
  { label: "Purple", hex: "#a855f7" },
  { label: "White", hex: "#ffffff" },
] as const;

const STATE_ROWS: { state: LightState; label: string }[] = [
  { state: "ok", label: "OK" },
  { state: "attention", label: "Attention" },
  { state: "warn", label: "Warning" },
  { state: "critical", label: "Critical" },
];

/** Settings › Nodes (M2 + M5b): nodes list + global status-light quiet hours, colour palette & TDS default. */
export function Nodes({ current, children }: { current?: string; children?: React.ReactNode }) {
  const broker = useBroker();
  const [showRemoved, setShowRemoved] = useState(false);
  const [adding, setAdding] = useState(false);
  const nodes = useNodes(showRemoved);
  const settings = useSettings().data;
  const tz = settings?.timezone ?? "UTC";
  if (broker.data && !broker.data.configured && nodes.data?.length === 0)
    return <EmptyBox icon="node" text={N.noBroker} />;
  const list = nodes.data ?? [];
  const waiting = list.filter((n) => n.status === "waiting");
  const attached = list.filter((n) => n.status === "attached");
  const removed = list.filter((n) => n.status === "removed");
  const noLogin = list.filter((n) => n.login_missing && n.status !== "removed");
  const group = (title: string, items: typeof list) =>
    items.length > 0 && (
      <section aria-label={title} className="stack-tight">
        <h2 className="settings-group-title">{title}</h2>
        <div className="kit-card">
          {items.map((n) => (
            <NodeRow key={n.id} n={n} tz={tz} current={n.id === current} />
          ))}
        </div>
      </section>
    );
  return (
    <>
      {children}
      <div className="nodes-intro-row">
        <p className="muted settings-intro">{N.intro}</p>
        {broker.data?.configured && (
          <button type="button" className="link-button settings-add" onClick={() => setAdding(true)}>
            <Icon name="plus" size={16} />
            {N.add.button}
          </button>
        )}
      </div>
      {broker.data && !broker.data.configured && <EmptyBox icon="node" text={N.noBroker} />}
      {adding && <AddNodeSheet onClose={() => setAdding(false)} />}
      {nodes.isPending ? (
        <Skeleton kind="rows" rows={2} />
      ) : nodes.isError ? (
        <p role="alert">{errorText(nodes.error)}</p>
      ) : (
        <>
          {list.length === 0 && <EmptyBox icon="node" text={N.empty} />}
          {group(N.waitingN(waiting.length), waiting)}
          {group(N.attachedN(attached.length), attached)}
          {noLogin.map((n) => (
            <p key={n.id} role="alert" className="notice-warn">
              {N.noLogin(nodeName(n))}
            </p>
          ))}
          {showRemoved && group(N.removedN(removed.length), removed)}
          <button type="button" className="link-button nodes-removed-toggle" onClick={() => setShowRemoved((v) => !v)}>
            {showRemoved ? N.hideRemoved : N.showRemoved}
          </button>
        </>
      )}
      {!current && settings && <StatusLightDefaults />}
    </>
  );
}

function StatusLightDefaults() {
  const settings = useSettings().data;
  const patch = usePatchSettings();
  const toast = useToast();
  const quiet = settings?.status_light_quiet ?? SETTINGS_DEFAULTS.status_light_quiet;
  const colors = settings?.status_light_colors ?? SETTINGS_DEFAULTS.status_light_colors;
  const tds = settings?.tds_factor ?? SETTINGS_DEFAULTS.tds_factor;

  const save = (body: Parameters<typeof patch.mutate>[0]) =>
    patch.mutate(body, { onError: (err) => toast.show(errorText(err)) });

  return (
    <section aria-label="Status lights & defaults" className="stack-tight">
      <h2 className="settings-group-title">Status lights &amp; defaults</h2>
      <div className="kit-card node-settings-card">
        <div className="node-setting-block">
          <div className="node-setting-row">
            <span className="kit-row-main">
              <span className="kit-row-title">Quiet hours</span>
              <span className="kit-row-sub">Dims non-critical node lights at night; safety alerts always override</span>
            </span>
            <Switch
              on={quiet.enabled}
              onChange={(enabled) => save({ status_light_quiet: { ...quiet, enabled } })}
              label="Status light quiet hours"
            />
          </div>

          {quiet.enabled && (
            <div className="node-time-range">
              <TimeField
                label="Quiet hours from"
                value={quiet.from}
                onSave={(from) => save({ status_light_quiet: { ...quiet, from } })}
              />
              <span className="muted" aria-hidden="true">
                –
              </span>
              <TimeField
                label="Quiet hours to"
                value={quiet.to}
                onSave={(to) => save({ status_light_quiet: { ...quiet, to } })}
              />
            </div>
          )}
        </div>

        <div className="node-setting-block">
          <span className="kit-row-title">State colours</span>
          <div className="stack-tight">
            {STATE_ROWS.map(({ state, label }) => {
              const cur = colors[state];
              return (
                <div key={state} className="node-color-row">
                  <span className="node-color-label">
                    <span
                      className="node-color-dot"
                      style={{ backgroundColor: cur === "#000000" ? "transparent" : cur }}
                      data-off={cur === "#000000" ? "true" : "false"}
                    />
                    <span>{label}</span>
                  </span>
                  <div className="node-swatch-row">
                    {SWATCHES.map((sw) => {
                      const selected = cur.toLowerCase() === sw.hex;
                      return (
                        <button
                          key={sw.hex}
                          type="button"
                          aria-label={`${label}: ${sw.label}`}
                          aria-pressed={selected}
                          disabled={patch.isPending}
                          className="node-swatch"
                          data-selected={selected ? "true" : "false"}
                          data-off={sw.hex === "#000000" ? "true" : "false"}
                          onClick={() => save({ status_light_colors: { ...colors, [state]: sw.hex } })}
                        >
                          <span
                            className="node-swatch-dot"
                            style={{ backgroundColor: sw.hex === "#000000" ? "transparent" : sw.hex }}
                            data-off={sw.hex === "#000000" ? "true" : "false"}
                          />
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="node-setting-block">
          <span className="kit-row-title">Default TDS factor</span>
          <div className="chip-row">
            {TDS_FACTOR_PRESETS.map((f) => (
              <button
                key={f}
                type="button"
                className="chip-button"
                aria-pressed={tds === f}
                disabled={patch.isPending}
                onClick={() => save({ tds_factor: f })}
              >
                {f}
              </button>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
