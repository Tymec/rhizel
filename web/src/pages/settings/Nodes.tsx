import { type LightState, SETTINGS_DEFAULTS, TDS_FACTOR_PRESETS } from "@rhizel/shared";
import { useState } from "react";
import { useSearchParams } from "react-router";
import { usePatchSettings, useSettings } from "../../api/careQueries";
import { useBroker, useNodes, useNodeTemplates } from "../../api/nodeQueries";
import { Icon } from "../../components/icons";
import { EmptyBox, Segmented } from "../../components/kit";
import { AddNodeSheet } from "../../components/nodes/AddNodeSheet";
import { NodeRow } from "../../components/nodes/NodeRow";
import { nodeName } from "../../components/nodes/nodeWords";
import { TemplatesTab } from "../../components/nodes/TemplateList";
import { errorText, loadErrorText } from "../../components/SaveForm";
import { Skeleton } from "../../components/Skeleton";
import { Switch } from "../../components/Switch";
import { TimeField } from "../../components/TimeField";
import { useToast } from "../../components/Toast";
import { strings } from "../../strings";

const N = strings.nodes;
const P = N.page;
const D = N.defaults;

const SWATCHES = [
  { label: D.swatches.off, hex: "#000000" },
  { label: D.swatches.green, hex: "#22c55e" },
  { label: D.swatches.blue, hex: "#3b82f6" },
  { label: D.swatches.amber, hex: "#f59e0b" },
  { label: D.swatches.red, hex: "#ef4444" },
  { label: D.swatches.cyan, hex: "#06b6d4" },
  { label: D.swatches.purple, hex: "#a855f7" },
  { label: D.swatches.white, hex: "#ffffff" },
] as const;

const STATES: LightState[] = ["ok", "attention", "warn", "critical"];

type Tab = "nodes" | "templates" | "defaults";

/**
 * Settings › Nodes: three tabs (`?tab=templates|defaults`), like Propagate's. Beside a node on a wide screen
 * (`current`) it is just the list.
 */
export function Nodes({ current, children }: { current?: string; children?: React.ReactNode }) {
  const [params, setParams] = useSearchParams();
  const [creating, setCreating] = useState(false);
  const [adding, setAdding] = useState(false);
  const broker = useBroker();
  if (current) return <NodesTab current={current}>{children}</NodesTab>;
  const raw = params.get("tab");
  const tab: Tab = raw === "templates" || raw === "defaults" ? raw : "nodes";
  return (
    <>
      {children}
      <Segmented
        label={N.tabs.label}
        value={tab}
        options={[
          { value: "nodes", label: N.tabs.nodes },
          { value: "templates", label: N.tabs.templates },
          { value: "defaults", label: N.tabs.defaults },
        ]}
        onChange={(t) => setParams(t === "nodes" ? {} : { tab: t }, { replace: true })}
      />
      <div className="nodes-intro-row">
        {tab === "nodes" && <p className="muted settings-intro">{N.intro}</p>}
        {tab === "templates" && <TemplatesIntro />}
        {tab === "defaults" && <p className="muted settings-intro">{D.intro}</p>}
        {tab === "nodes" && broker.data?.configured && (
          <button type="button" className="link-button settings-add" onClick={() => setAdding(true)}>
            <Icon name="plus" size={16} />
            {N.add.button}
          </button>
        )}
        {tab === "templates" && (
          <button type="button" className="link-button settings-add" onClick={() => setCreating(true)}>
            <Icon name="plus" size={16} />
            {N.templates.add}
          </button>
        )}
      </div>
      {tab === "nodes" && <NodesTab adding={adding} onAddingDone={() => setAdding(false)} />}
      {tab === "templates" && <TemplatesTab creating={creating} onCreatingDone={() => setCreating(false)} />}
      {tab === "defaults" && <DefaultsTab />}
    </>
  );
}

/** "5 templates · 1 yours" in the Templates tab's intro row (the list below shares the cached query). */
function TemplatesIntro() {
  const q = useNodeTemplates();
  if (!q.data) return <span />;
  const own = q.data.filter((t) => !t.builtin).length;
  return <p className="muted settings-intro">{N.templates.summary(q.data.length, own)}</p>;
}

function NodesTab({
  current,
  children,
  adding = false,
  onAddingDone,
}: {
  current?: string;
  children?: React.ReactNode;
  adding?: boolean;
  onAddingDone?: () => void;
}) {
  const broker = useBroker();
  const [addingHere, setAddingHere] = useState(false);
  const [showRemoved, setShowRemoved] = useState(false);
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
      {current && children}
      {current && (
        <div className="nodes-intro-row">
          <p className="muted settings-intro">{N.intro}</p>
          {broker.data?.configured && (
            <button type="button" className="link-button settings-add" onClick={() => setAddingHere(true)}>
              <Icon name="plus" size={16} />
              {N.add.button}
            </button>
          )}
        </div>
      )}
      {broker.data && !broker.data.configured && <EmptyBox icon="node" text={N.noBroker} />}
      {(adding || addingHere) && (
        <AddNodeSheet
          onClose={() => {
            setAddingHere(false);
            onAddingDone?.();
          }}
        />
      )}
      {nodes.isPending ? (
        <Skeleton kind="rows" rows={2} />
      ) : nodes.isError ? (
        <p className="form-error" role="alert">
          {loadErrorText(nodes.error)}
        </p>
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
    </>
  );
}

/** Defaults for every node: status lights, the TDS factor, and whether dry levels are suggested. */
function DefaultsTab() {
  const q = useSettings();
  if (q.isError)
    return (
      <p className="form-error" role="alert">
        {loadErrorText(q.error)}
      </p>
    );
  if (!q.data) return <Skeleton kind="rows" rows={2} />;
  return (
    <>
      <StatusLightDefaults />
      <ReadingDefaults />
    </>
  );
}

function StatusLightDefaults() {
  const settings = useSettings().data;
  const patch = usePatchSettings();
  const toast = useToast();
  const quiet = settings?.status_light_quiet ?? SETTINGS_DEFAULTS.status_light_quiet;
  const colors = settings?.status_light_colors ?? SETTINGS_DEFAULTS.status_light_colors;

  const save = (body: Parameters<typeof patch.mutate>[0]) =>
    patch.mutate(body, { onError: (err) => toast.show(errorText(err)) });

  return (
    <section aria-label={D.statusLights} className="stack-tight">
      <h2 className="settings-group-title">{D.statusLights}</h2>
      <div className="kit-card node-settings-card">
        <div className="node-setting-block">
          <div className="node-setting-row">
            <span className="kit-row-main">
              <span className="kit-row-title">{P.quietHours}</span>
              <span className="kit-row-sub">{D.quietSub}</span>
            </span>
            <Switch
              on={quiet.enabled}
              onChange={(enabled) => save({ status_light_quiet: { ...quiet, enabled } })}
              label={D.quietSwitch}
            />
          </div>

          {quiet.enabled && (
            <div className="node-time-range">
              <TimeField
                label={P.quietFrom}
                value={quiet.from}
                onSave={(from) => save({ status_light_quiet: { ...quiet, from } })}
              />
              <span className="muted" aria-hidden="true">
                –
              </span>
              <TimeField
                label={P.quietTo}
                value={quiet.to}
                onSave={(to) => save({ status_light_quiet: { ...quiet, to } })}
              />
            </div>
          )}
        </div>

        <div className="node-setting-block">
          <span className="kit-row-title">{D.stateColours}</span>
          <div className="stack-tight">
            {STATES.map((state) => {
              const label = P.lightStates[state];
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
      </div>
    </section>
  );
}

function ReadingDefaults() {
  const settings = useSettings().data;
  const patch = usePatchSettings();
  const toast = useToast();
  const tds = settings?.tds_factor ?? SETTINGS_DEFAULTS.tds_factor;
  const suggest = settings?.suggest_dry_levels ?? SETTINGS_DEFAULTS.suggest_dry_levels;
  const save = (body: Parameters<typeof patch.mutate>[0]) =>
    patch.mutate(body, { onError: (err) => toast.show(errorText(err)) });
  return (
    <section aria-label={D.readings} className="stack-tight">
      <h2 className="settings-group-title">{D.readings}</h2>
      <div className="kit-card node-settings-card">
        <div className="node-setting-block">
          <span className="kit-row-title">{D.tdsFactor}</span>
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

        <div className="node-setting-block">
          <div className="node-setting-row">
            <span className="kit-row-main">
              <span className="kit-row-title">{D.suggestSwitch}</span>
              <span className="kit-row-sub">{D.suggestHint}</span>
            </span>
            <Switch on={suggest} onChange={(v) => save({ suggest_dry_levels: v })} label={D.suggestSwitch} />
          </div>
          <small className="muted">{D.suggestNote}</small>
        </div>
      </div>
    </section>
  );
}
