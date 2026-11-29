import type { NodeView } from "@rhizel/shared";
import { useState } from "react";
import { useNavigate, useParams } from "react-router";
import { useSettings } from "../api/careQueries";
import { useClearBad, useDetachNode, useNode, useRemoveNode, useUpdateNode } from "../api/nodeQueries";
import { TextField } from "../components/fields";
import { Icon } from "../components/icons";
import { Badge, TopBar } from "../components/kit";
import { AddNodeSheet } from "../components/nodes/AddNodeSheet";
import { AttachSheet } from "../components/nodes/AttachSheet";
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
import { WakeEvery } from "../components/nodes/WakeEvery";
import { errorText } from "../components/SaveForm";
import { Sheet } from "../components/Sheet";
import { Skeleton } from "../components/Skeleton";
import { AlertBanners } from "../components/sensors/AlertBanner";
import { ChartSheet } from "../components/sensors/ChartSheet";
import type { ChartSource } from "../components/sensors/ChartView";
import { useToast } from "../components/Toast";
import { strings } from "../strings";
import { useWide } from "../useWide";
import { Nodes } from "./settings/Nodes";

const N = strings.nodes;

/** A node's page (M2 design §6): status, battery, wake interval, sensors, events, bad messages, actions. */
export function Node() {
  const { id = "" } = useParams();
  const wide = useWide();
  const body = <NodeBody id={id} />;
  if (!wide) return body;
  // Wide: the list stays on the left, the node on the right (mockup "Desktop — Settings › Nodes").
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
  const tz = useSettings().data?.timezone ?? "UTC";
  const wide = useWide();
  return (
    <section className="page page-narrow stack node-page">
      <TopBar backTo="/settings/nodes" backLabel={N.title} title={node.data ? nodeName(node.data) : undefined} />
      {node.isPending ? (
        <Skeleton kind="rows" rows={4} />
      ) : node.isError ? (
        <p role="alert">{errorText(node.error)}</p>
      ) : (
        <NodeDetail n={node.data} tz={tz} wide={wide} />
      )}
    </section>
  );
}

function NodeDetail({ n, tz }: { n: NodeView; tz: string; wide?: boolean }) {
  const status = statusText(n, tz);
  const [sheet, setSheet] = useState<"attach" | "rename" | "remove" | "password" | null>(null);
  const [chart, setChart] = useState<ChartSource | null>(null);
  const detach = useDetachNode(n.id);
  const toast = useToast();
  const sub = [n.id, roleWord(n.role), n.system && `${N.onSystem} ${n.system.name}`].filter(Boolean).join(" · ");
  const next = clock(n.next_wake_at, tz);
  return (
    <>
      <header className="page-head">
        <div className="page-head-main">
          <div className="species-head-title">
            <h1>{nodeName(n)}</h1>
            {n.simulated && <Badge tone="plain">{N.simulated}</Badge>}
          </div>
          <p className="muted small node-sub">{sub}</p>
        </div>
      </header>

      <div className="kit-card node-status">
        <div className="node-status-head">
          <LiveDot liveness={n.liveness} />
          <span className="kit-row-main">
            <span className="kit-row-title">{status.title}</span>
            {status.sub && <span className="kit-row-sub">{status.sub}</span>}
          </span>
        </div>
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

      {n.power === "battery" && n.status !== "removed" && (
        <section aria-label={N.wakeEvery} className="stack-tight">
          <h2 className="settings-group-title">{N.wakeEvery}</h2>
          <WakeEvery id={n.id} value={n.report_s} />
          {n.config?.pending && <p className="notice-warn small">{next ? N.appliesAtWake(next) : N.appliesSoon}</p>}
          {n.config?.rejected && <p className="notice-warn small">{N.rejected(n.config.rejected.join(", "))}</p>}
        </section>
      )}

      {n.risky && <p className="notice-warn">{N.risky}</p>}
      {n.status !== "removed" && <AlertBanners nodeId={n.id} />}

      <section aria-label={N.sensors} className="stack-tight">
        <h2 className="settings-group-title">{N.sensors}</h2>
        <div className="kit-card">
          {n.entities
            .filter((e) => !e.gone)
            .map((e) =>
              e.kind === "sensor" || e.kind === "binary_sensor" ? (
                <button
                  key={e.id}
                  type="button"
                  className="kit-row node-sensor"
                  aria-label={strings.chart.open(sensorName(e))}
                  onClick={() => setChart({ node_id: n.id, entity_id: e.id, label: sensorName(e), unit: e.unit })}
                >
                  <span className="kit-row-main">
                    <span className="kit-row-title">{sensorName(e)}</span>
                    <span className="kit-row-sub">{e.bound ? dayRange(e) : N.notBound}</span>
                  </span>
                  <b className="tabular">{sensorValue(e)}</b>
                  <Icon name="forward" size={16} className="kit-row-chevron" />
                </button>
              ) : (
                <div key={e.id} className="kit-row node-sensor">
                  <span className="kit-row-main">
                    <span className="kit-row-title">{sensorName(e)}</span>
                    <span className="kit-row-sub">{e.bound ? dayRange(e) : N.notBound}</span>
                  </span>
                  <b className="tabular">{sensorValue(e)}</b>
                </div>
              ),
            )}
        </div>
      </section>
      <ChartSheet source={chart} sub={n.name ?? n.id} onClose={() => setChart(null)} />

      {n.events.length > 0 && (
        <section aria-label={N.recent} className="stack-tight">
          <h2 className="settings-group-title">{N.recent}</h2>
          <div className="kit-card node-events">
            {n.events.slice(0, 8).map((e) => (
              <div key={`${e.time}${e.type}`} className="node-event">
                <span className="muted tabular">{clock(e.time, tz)}</span>
                <span>{N.events[e.type] ?? e.type}</span>
              </div>
            ))}
          </div>
        </section>
      )}

      {n.bad.count > 0 && <BadMessages n={n} tz={tz} />}

      {n.status !== "removed" && (
        <div className="kit-card">
          <button type="button" className="kit-row" onClick={() => setSheet("rename")}>
            <span className="kit-row-main kit-row-title">{N.rename}</span>
            <Icon name="forward" size={16} className="kit-row-chevron" />
          </button>
          {!n.risky && (
            <button type="button" className="kit-row" onClick={() => setSheet("attach")}>
              <span className="kit-row-main kit-row-title">{n.system ? N.move : N.attach}</span>
              <Icon name="forward" size={16} className="kit-row-chevron" />
            </button>
          )}
          {n.system && (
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

      {sheet === "attach" && <AttachSheet node={n} onClose={() => setSheet(null)} />}
      {sheet === "rename" && <RenameSheet n={n} onClose={() => setSheet(null)} />}
      {sheet === "remove" && <RemoveSheet n={n} onClose={() => setSheet(null)} />}
      {sheet === "password" && <AddNodeSheet node={n} onClose={() => setSheet(null)} />}
    </>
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

function RenameSheet({ n, onClose }: { n: NodeView; onClose: () => void }) {
  const update = useUpdateNode(n.id);
  const toast = useToast();
  const [name, setName] = useState(n.name ?? "");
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
            update.mutate({ name: name.trim() }, { onSuccess: onClose, onError: (err) => toast.show(errorText(err)) })
          }
        >
          {N.save}
        </button>
      }
    >
      <TextField label={N.name} required value={name} onChange={setName} />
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
