import {
  entityWords,
  relTime,
  type SafetyEventView,
  type SafetyNodeView,
  type SafetyProbeView,
  type SafetyRackView,
} from "@rhizel/shared";
import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { useSettings } from "../api/careQueries";
import {
  useSafety,
  useSafetyAck,
  useSafetyMaintenance,
  useSafetySilence,
  useSimSafetyTrigger,
} from "../api/safetyQueries";
import { PhoneSettingsLink } from "../components/BottomNav";
import { Icon } from "../components/icons";
import { Card, EmptyState } from "../components/kit";
import { useAlertCount } from "../components/navItems";
import { roleWord } from "../components/nodes/nodeWords";
import { errorText } from "../components/SaveForm";
import { Skeleton } from "../components/Skeleton";
import { MaintenanceSheet, type MaintenanceTarget } from "../components/safety/MaintenanceSheet";
import { MonthlyTestSheet } from "../components/safety/MonthlyTestSheet";
import { SafetyEmergencyBanner } from "../components/safety/SafetyEmergencyBanner";
import { formatCountdown, useNowMs } from "../components/safety/timeFormat";
import { useToast } from "../components/Toast";
import { strings } from "../strings";
import { useWide } from "../useWide";

const S = strings.safety;

function rackStatePill(r: SafetyRackView): { tone: "ok" | "warn" | "danger" | "muted"; label: string } {
  if (r.bus_disagreement) return { tone: "danger", label: "Bus disagreement" };
  if (r.state === "TRIPPED") return { tone: "danger", label: "Tripped" };
  if (r.state === "SAFE_HOLD") return { tone: "danger", label: "Safe hold" };
  if (r.state === "BUS_LOST") return { tone: "danger", label: "Bus lost" };
  if (r.state === "OFFLINE") return { tone: "danger", label: "Offline" };
  if (r.state === "MAINT")
    return {
      tone: "warn",
      label: `Maintenance · ${r.active_maintenance.length} ${r.active_maintenance.length === 1 ? "tray" : "trays"}`,
    };
  if (r.state === "TEST") return { tone: "warn", label: "Testing probe" };
  if (r.state === "ARMED") return { tone: "ok", label: "Armed" };
  return { tone: "muted", label: "Unmonitored" };
}

function nodeDotTone(n: SafetyNodeView): "ok" | "warn" | "danger" | "muted" {
  if (n.liveness !== "online") return "danger";
  if (n.state === "TRIPPED" || n.state === "SAFE_HOLD" || n.state === "BUS_LOST") return "danger";
  if (n.state === "MAINT" || n.state === "TEST") return "warn";
  if (n.state === "ARMED") return "ok";
  return "muted";
}

function probeDotTone(p: SafetyProbeView): "ok" | "warn" | "danger" | "muted" {
  if (p.status === "wet" || p.status === "fault") return "danger";
  if (p.status === "maint" || p.status === "test") return "warn";
  if (p.status === "ok") return "ok";
  return "muted";
}

function eventLabel(e: SafetyEventView): string {
  switch (e.type) {
    case "leak_detected":
      return `Leak detected (${e.entity_id ? entityWords(e.entity_id) : "probe"})`;
    case "leak_cleared":
      return `Leak cleared (${e.entity_id ? entityWords(e.entity_id) : "probe"})`;
    case "bus_tripped":
      return "Safety bus tripped";
    case "bus_cleared":
      return "Safety bus cleared";
    case "safety_ack":
      return "Latch acknowledged";
    case "maintenance_on":
      return `Maintenance started (${e.data.scope ? entityWords(String(e.data.scope)) : "tray"})`;
    case "maintenance_off":
      return `Maintenance ended (${e.data.scope ? entityWords(String(e.data.scope)) : "tray"})`;
    case "sensor_tested":
      return `Probe tested (${e.entity_id ? entityWords(e.entity_id) : "probe"})`;
    case "fault":
      return `Fault (${e.entity_id ? entityWords(e.entity_id) : "node"})`;
    case "came_online":
      return "Node came online";
    case "went_offline":
      return "Node went offline";
    default:
      return e.type.replaceAll("_", " ");
  }
}

/** Dedicated Water Safety page (`/safety`, M5c §4). */
export function Safety() {
  const wide = useWide();
  const safety = useSafety();
  const alertCount = useAlertCount();
  const settings = useSettings().data;
  const ack = useSafetyAck();
  const silence = useSafetySilence();
  const maintMut = useSafetyMaintenance();
  const simTrig = useSimSafetyTrigger();
  const toast = useToast();
  const [params, setParams] = useSearchParams();

  const [maintTarget, setMaintTarget] = useState<MaintenanceTarget | null>(null);
  const [testRun, setTestRun] = useState<{ probes: SafetyProbeView[]; startIdx: number } | null>(null);

  const data = safety.data;
  const hasTimers = Boolean(data && (data.summary.active_maintenance > 0 || data.summary.active_tests > 0));
  const nowMs = useNowMs(hasTimers);

  // Deep link `/safety?extend=<nodeId>:<scope>` from 5-min maintenance_expiring notification (WS-MNT-03).
  const extendParam = params.get("extend");
  useEffect(() => {
    if (!extendParam || !data) return;
    const [nodeId, scope] = extendParam.split(":");
    if (!nodeId || !scope) return;
    const allNodes = [...data.racks.flatMap((r) => r.nodes), ...data.unassigned_nodes];
    const node = allNodes.find((n) => n.id === nodeId);
    if (node) {
      const nodeProbes = data.probes.filter((p) => p.node_id === node.id);
      setMaintTarget({ node, probes: nodeProbes, initialScope: scope });
    }
    setParams(
      (p) => {
        p.delete("extend");
        return p;
      },
      { replace: true },
    );
  }, [extendParam, data, setParams]);

  const allProbes = data?.probes ?? [];
  const testableProbes = allProbes.filter((p) => p.node_liveness === "online");
  const currentTestsCount = allProbes.filter((p) => !p.test_due && p.last_tested_at !== null).length;

  const hasAnyNodes = Boolean(data && (data.racks.some((r) => r.nodes.length > 0) || data.unassigned_nodes.length > 0));
  const monitoredCount = data ? data.racks.filter((r) => r.nodes.length > 0).length : 0;
  const subtitleParts =
    data && hasAnyNodes
      ? [
          monitoredCount > 0 ? `${monitoredCount} ${monitoredCount === 1 ? "rack" : "racks"} monitored` : null,
          data.summary.active_maintenance > 0
            ? `${data.summary.active_maintenance} ${data.summary.active_maintenance === 1 ? "tray" : "trays"} in maintenance`
            : null,
          data.summary.tests_due > 0
            ? `${data.summary.tests_due} ${data.summary.tests_due === 1 ? "probe" : "probes"} due for monthly test`
            : null,
        ].filter(Boolean)
      : [];

  const openMaintenance = (node: SafetyNodeView, scope: string) => {
    if (!data) return;
    setMaintTarget({
      node,
      probes: data.probes.filter((p) => p.node_id === node.id),
      initialScope: scope,
    });
  };

  return (
    <section className="page stack">
      <header className="page-head today-head">
        <div className="page-head-main">
          <h1>{S.title}</h1>
          {subtitleParts.length > 0 && <p className="muted">{subtitleParts.join(" · ")}</p>}
        </div>
        {wide ? (
          testableProbes.length > 0 && (
            <div className="page-head-actions">
              <button
                type="button"
                className="button-primary"
                onClick={() => setTestRun({ probes: testableProbes, startIdx: 0 })}
              >
                {S.startMonthlyTest}
              </button>
            </div>
          )
        ) : (
          <div className="today-head-actions">
            <Link
              to="/alerts"
              className="icon-button bell-link"
              aria-label={alertCount > 0 ? strings.alerts.badge(alertCount) : strings.alerts.nav}
            >
              <Icon name="bell" size={20} />
              {alertCount > 0 && (
                <span className="nav-badge" data-tone="warn" aria-hidden="true">
                  {alertCount}
                </span>
              )}
            </Link>
            <PhoneSettingsLink />
          </div>
        )}
      </header>

      {data && !data.push_ready && (
        <div className="safety-banner" data-tone="warn" role="status">
          <div className="safety-banner-main">
            <div className="safety-banner-title">{S.pushWarnTitle}</div>
            <div className="muted small">{S.pushWarnSub}</div>
          </div>
          <Link to="/settings/notifications" className="button-outline safety-btn-sm safety-btn-warn">
            {S.pushWarnAction}
          </Link>
        </div>
      )}

      <SafetyEmergencyBanner onSafetyPage />

      {safety.error && <p className="form-error">{errorText(safety.error)}</p>}
      {!data && !safety.error && <Skeleton kind="rows" rows={4} />}

      {data?.racks.every((r) => r.nodes.length === 0) && data.unassigned_nodes.length === 0 && (
        <Card pad>
          <EmptyState title={S.noNodesTitle}>
            <p className="muted small">{S.noNodesSub}</p>
          </EmptyState>
        </Card>
      )}

      {data && (data.racks.some((r) => r.nodes.length > 0) || data.unassigned_nodes.length > 0) && (
        <div className="safety-grid">
          {/* Left column: Racks, bus nodes, probes & monthly tests */}
          <div className="stack">
            {data.racks.some((r) => r.nodes.length > 0) && (
              <section className="stack-tight" aria-label={S.racksHeading}>
                <div className="section-h">
                  <h2>{S.racksHeading}</h2>
                </div>
                <div className="stack">
                  {data.racks
                    .filter((r) => r.nodes.length > 0)
                    .map((r) => {
                      const pill = rackStatePill(r);
                      const master = r.nodes.find((n) => n.id === r.master_node_id) ?? r.nodes[0];
                      const canAllT1 = Boolean(
                        master &&
                          master.liveness === "online" &&
                          master.capabilities.includes("maintenance") &&
                          r.probes.some((p) => p.kind === "tray" && p.can_mute),
                      );
                      return (
                        <div
                          key={r.id}
                          className="kit-card safety-rack-card"
                          data-emergency={
                            r.state === "TRIPPED" || r.state === "SAFE_HOLD" || r.bus_disagreement ? "true" : undefined
                          }
                        >
                          <div className="safety-rack-bar">
                            <div>
                              <b>{r.name}</b>
                              <span className="muted small">
                                {r.location_name ? `${r.location_name} · ` : ""}
                                {r.nodes.length} {r.nodes.length === 1 ? "node" : "nodes"} on safety bus
                              </span>
                            </div>
                            <div className="safety-row-acts">
                              {canAllT1 && master && (
                                <button
                                  type="button"
                                  className="link-button safety-rack-all-t1"
                                  disabled={maintMut.isPending}
                                  onClick={() =>
                                    maintMut.mutate(
                                      { nodeId: master.id, scope: "all_t1", minutes: 30 },
                                      {
                                        onSuccess: () => toast.show("All T1 trays muted for 30 min"),
                                        onError: (err) => toast.show(errorText(err)),
                                      },
                                    )
                                  }
                                >
                                  {S.allT1Action}
                                </button>
                              )}
                              <span className="safety-pill" data-tone={pill.tone}>
                                {pill.label}
                              </span>
                            </div>
                          </div>

                          {r.bus_disagreement && (
                            <div className="safety-notice safety-rack-notice" data-tone="danger" role="alert">
                              <strong>{S.busDisagreementTitle}:</strong> {S.busDisagreementSub}
                            </div>
                          )}

                          <div className="safety-sub-label">{S.busNodesLabel}</div>
                          {r.nodes.map((n, i) => {
                            const localWetSources = r.probes
                              .concat(r.floor_sentinels)
                              .filter((p) => p.node_id === n.id && (p.wet || p.status === "fault"));
                            const canAck =
                              n.liveness === "online" &&
                              (n.state === "TRIPPED" || n.state === "SAFE_HOLD") &&
                              localWetSources.length === 0;
                            const isLatched = n.state === "TRIPPED" || n.state === "SAFE_HOLD";
                            return (
                              <div
                                key={n.id}
                                className={`safety-row safety-row-clickable ${i === 0 ? "safety-row-first" : ""}`}
                              >
                                <Link to={`/nodes/${n.id}`} className="safety-row-link">
                                  <span className="safety-dot" data-tone={nodeDotTone(n)} aria-hidden="true" />
                                  <span className="safety-row-main">
                                    <span className="safety-row-title ellipsis">
                                      {n.name ?? n.id}
                                      {n.simulated && <span className="badge badge-plain node-sim">SIM</span>}
                                    </span>
                                    <span className="safety-row-sub ellipsis">
                                      {n.bus_role === "master" ? "Bus master" : "Bus member"} · {n.id}
                                      {n.last_seen_at ? ` · Seen ${relTime(n.last_seen_at)}` : ""}
                                    </span>
                                    {isLatched && localWetSources.length > 0 && (
                                      <span className="safety-row-hint">{S.ackDryHint}</span>
                                    )}
                                  </span>
                                </Link>
                                <div className="safety-row-acts">
                                  <span
                                    className="safety-pill"
                                    data-tone={n.bus === "tripped" ? "danger" : n.bus === "ok" ? "ok" : "muted"}
                                  >
                                    {n.bus === "tripped" ? "Bus tripped" : n.bus === "ok" ? "Bus OK" : "Bus unknown"}
                                  </span>
                                  {n.capabilities.includes("buzzer") && n.state === "TRIPPED" && !n.silenced_until && (
                                    <button
                                      type="button"
                                      className="safety-btn-danger-solid safety-btn-sm"
                                      disabled={silence.isPending}
                                      onClick={() =>
                                        silence.mutate(
                                          { nodeId: n.id, minutes: 15 },
                                          {
                                            onSuccess: () => toast.show("Buzzer silenced for 15 min"),
                                            onError: (err) => toast.show(errorText(err)),
                                          },
                                        )
                                      }
                                    >
                                      Silence
                                    </button>
                                  )}
                                  {isLatched && (
                                    <button
                                      type="button"
                                      className="button-outline safety-btn-sm safety-btn-danger-out"
                                      disabled={!canAck || ack.isPending}
                                      title={localWetSources.length > 0 ? S.ackDryHint : undefined}
                                      onClick={() =>
                                        ack.mutate(
                                          { nodeId: n.id },
                                          {
                                            onSuccess: () => toast.show(`${n.name ?? n.id} acknowledged`),
                                            onError: (err) => toast.show(errorText(err)),
                                          },
                                        )
                                      }
                                    >
                                      {n.bus_role === "member" ? S.ackMember : S.ackLatch}
                                    </button>
                                  )}
                                  {!isLatched && <Icon name="forward" size={16} className="kit-row-chevron" />}
                                </div>
                              </div>
                            );
                          })}

                          {(r.probes.length > 0 || r.floor_sentinels.length > 0) && (
                            <>
                              <div className="safety-sub-label">{S.probesLabel}</div>
                              {r.probes.map((p, i) => {
                                const ownerNode = r.nodes.find((n) => n.id === p.node_id);
                                return (
                                  <div
                                    key={`${p.node_id}:${p.entity_id}`}
                                    className={`safety-row ${i === 0 ? "safety-row-first" : ""}`}
                                  >
                                    <span className="safety-dot" data-tone={probeDotTone(p)} aria-hidden="true" />
                                    <div className="safety-row-main">
                                      <span className="safety-row-title ellipsis">{p.label}</span>
                                      <span className="safety-row-sub tabular">
                                        {p.status === "fault" ? "Fault (open circuit)" : p.wet ? "Wet" : "Dry"}
                                        {p.maintenance_until
                                          ? ` · Muted ${formatCountdown(p.maintenance_until, nowMs)} left`
                                          : p.testing_until
                                            ? ` · Testing (${formatCountdown(p.testing_until, nowMs)} left)`
                                            : " · Armed"}
                                        {p.kind === "t2" ? " · Single-scope only" : ""}
                                      </span>
                                    </div>
                                    {p.can_mute && ownerNode && ownerNode.liveness === "online" && (
                                      <button
                                        type="button"
                                        className={`button-outline safety-btn-sm ${p.maintenance_until ? "safety-btn-warn" : ""}`}
                                        onClick={() => openMaintenance(ownerNode, p.entity_id)}
                                      >
                                        {p.maintenance_until ? S.manageAction : S.maintenanceAction}
                                      </button>
                                    )}
                                  </div>
                                );
                              })}
                              {r.floor_sentinels.map((p, i) => (
                                <div
                                  key={`${p.node_id}:${p.entity_id}`}
                                  className={`safety-row safety-row-floor ${r.probes.length === 0 && i === 0 ? "safety-row-first" : ""}`}
                                >
                                  <span className="safety-dot" data-tone={probeDotTone(p)} aria-hidden="true" />
                                  <div className="safety-row-main">
                                    <span className="safety-row-title">{p.label}</span>
                                    <span className="safety-row-sub">
                                      {p.status === "fault" ? "Fault" : p.wet ? "Wet" : "Dry"} · {S.floorAlwaysCritical}
                                    </span>
                                  </div>
                                  <span className="safety-pill" data-tone="muted">
                                    {S.floorNeverMuted}
                                  </span>
                                </div>
                              ))}
                            </>
                          )}

                          {settings?.developer_mode && r.nodes.some((n) => n.simulated) && (
                            <div className="safety-dev-strip">
                              {r.nodes
                                .filter((n) => n.simulated)
                                .map((n) => {
                                  const nodeProbes = r.probes
                                    .concat(r.floor_sentinels)
                                    .filter((p) => p.node_id === n.id);
                                  return (
                                    <div key={`dev-${n.id}`} className="safety-dev-group">
                                      <span className="safety-dev-strip-label">Sim · {n.role}</span>
                                      <div className="safety-dev-btns">
                                        {nodeProbes.map((p) => (
                                          <button
                                            key={p.entity_id}
                                            type="button"
                                            className="safety-dev-btn"
                                            disabled={simTrig.isPending}
                                            onClick={() =>
                                              simTrig.mutate(
                                                {
                                                  nodeId: n.id,
                                                  body: { action: p.wet ? "dry" : "wet", entity: p.entity_id },
                                                },
                                                { onError: (err) => toast.show(errorText(err)) },
                                              )
                                            }
                                          >
                                            {p.wet
                                              ? `Dry ${entityWords(p.entity_id)}`
                                              : `Wet ${entityWords(p.entity_id)}`}
                                          </button>
                                        ))}
                                        {n.bus_role === "member" && (
                                          <button
                                            type="button"
                                            className="safety-dev-btn"
                                            disabled={simTrig.isPending}
                                            onClick={() =>
                                              simTrig.mutate(
                                                {
                                                  nodeId: n.id,
                                                  body: { action: "bus_disagree", enabled: !r.bus_disagreement },
                                                },
                                                { onError: (err) => toast.show(errorText(err)) },
                                              )
                                            }
                                          >
                                            {r.bus_disagreement ? "Fix bus disagree" : "Bus disagree"}
                                          </button>
                                        )}
                                        {n.bus_role === "master" && (
                                          <button
                                            type="button"
                                            className="safety-dev-btn"
                                            disabled={simTrig.isPending}
                                            onClick={() =>
                                              simTrig.mutate(
                                                { nodeId: n.id, body: { action: "button_maint" } },
                                                { onError: (err) => toast.show(errorText(err)) },
                                              )
                                            }
                                          >
                                            Button 2× (all T1)
                                          </button>
                                        )}
                                      </div>
                                    </div>
                                  );
                                })}
                            </div>
                          )}
                        </div>
                      );
                    })}
                </div>
              </section>
            )}

            {data.unassigned_nodes.length > 0 && (
              <section className="stack-tight" aria-label={S.unassignedHeading}>
                <div className="section-h">
                  <h2>{S.unassignedHeading}</h2>
                </div>
                <div className="kit-card">
                  {data.unassigned_nodes.map((n, i) => (
                    <div key={n.id} className={`safety-row safety-row-clickable ${i === 0 ? "safety-row-first" : ""}`}>
                      <Link to={`/nodes/${n.id}`} className="safety-row-link">
                        <span className="safety-dot" data-tone={nodeDotTone(n)} aria-hidden="true" />
                        <span className="safety-row-main">
                          <span className="safety-row-title">{n.name ?? n.id}</span>
                          <span className="safety-row-sub">
                            {roleWord(n.role)} · Assign to a rack to monitor rack safety bus
                          </span>
                        </span>
                        <Icon name="forward" size={16} className="kit-row-chevron" />
                      </Link>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {allProbes.length > 0 && (
              <section className="stack-tight" aria-label={S.monthlyHeading}>
                <div className="section-h">
                  <h2>{S.monthlyHeading}</h2>
                  <div className="safety-section-meta">
                    <span className="muted small tabular">
                      {currentTestsCount} / {allProbes.length} current
                    </span>
                    {!wide && testableProbes.length > 0 && (
                      <button
                        type="button"
                        className="link-button"
                        onClick={() => setTestRun({ probes: testableProbes, startIdx: 0 })}
                      >
                        Start test
                      </button>
                    )}
                  </div>
                </div>
                <div className="kit-card">
                  {allProbes.map((p, i) => (
                    <div
                      key={`test-${p.node_id}:${p.entity_id}`}
                      className={`safety-row ${i === 0 ? "safety-row-first" : ""}`}
                    >
                      <span
                        className="safety-dot"
                        data-tone={
                          p.test_due || p.last_test_result === "failed" ? "warn" : p.last_tested_at ? "ok" : "muted"
                        }
                        aria-hidden="true"
                      />
                      <div className="safety-row-main">
                        <span className="safety-row-title ellipsis">{p.label}</span>
                        <span className="safety-row-sub tabular">
                          {p.last_tested_at
                            ? `Last tested ${relTime(p.last_tested_at)}${p.test_due ? " · Overdue (>35 d)" : ""}`
                            : `${S.neverTested}${p.test_due ? " · Overdue (>35 d)" : ""}`}
                        </span>
                      </div>
                      <div className="safety-row-acts">
                        <span
                          className="safety-pill"
                          data-tone={
                            p.test_due || p.last_test_result === "failed" ? "warn" : p.last_tested_at ? "ok" : "muted"
                          }
                        >
                          {p.last_test_result === "failed"
                            ? "Failed"
                            : p.test_due
                              ? S.dueBadge
                              : p.last_tested_at
                                ? S.okBadge
                                : "Pending"}
                        </span>
                        <button
                          type="button"
                          className="button-outline safety-btn-sm"
                          disabled={p.node_liveness !== "online"}
                          onClick={() => {
                            const startIdx = testableProbes.findIndex(
                              (x) => x.node_id === p.node_id && x.entity_id === p.entity_id,
                            );
                            if (startIdx >= 0) setTestRun({ probes: testableProbes, startIdx });
                          }}
                        >
                          {S.testAction}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}
          </div>

          {/* Right column: Commissioning checklists + Recent safety log */}
          <div className="stack">
            <section className="stack-tight" aria-label={S.commissioningHeading}>
              <div className="section-h">
                <h2>{S.commissioningHeading}</h2>
                <span className="muted small tabular">
                  {data.commissioning.length === 0 ? "All clear" : `${data.commissioning.length} pending`}
                </span>
              </div>
              <div className="kit-card">
                {data.commissioning.length === 0 ? (
                  <div className="safety-row safety-row-first">
                    <span className="safety-dot" data-tone="ok" aria-hidden="true" />
                    <span className="safety-row-sub">Every water system and leak probe is commissioned.</span>
                  </div>
                ) : (
                  data.commissioning.map((g, i) => (
                    <div
                      key={`${g.kind}-${g.target_id}-${g.entity_id ?? ""}`}
                      className={`safety-row safety-row-clickable ${i === 0 ? "safety-row-first" : ""}`}
                    >
                      <Link
                        to={g.target_type === "system" ? `/systems/${g.target_id}` : `/nodes/${g.target_id}`}
                        className="safety-row-link"
                      >
                        <span className="safety-dot" data-tone="warn" aria-hidden="true" />
                        <span className="safety-row-main">
                          <span className="safety-row-title ellipsis">{g.target_name}</span>
                          <span className="safety-row-sub">{g.detail}</span>
                        </span>
                        <Icon name="forward" size={16} className="kit-row-chevron" />
                      </Link>
                    </div>
                  ))
                )}
              </div>
            </section>

            <section className="stack-tight" aria-label={S.recentLogHeading}>
              <div className="section-h">
                <h2>{S.recentLogHeading}</h2>
              </div>
              <div className="kit-card">
                {data.recent_events.length === 0 ? (
                  <div className="safety-log-row">
                    <span className="muted small">No safety events recorded yet.</span>
                  </div>
                ) : (
                  data.recent_events.map((ev) => (
                    <div key={ev.id} className="safety-log-row">
                      <div className="safety-log-top">
                        <strong>{eventLabel(ev)}</strong>
                        <span className="muted small tabular">{relTime(ev.time)}</span>
                      </div>
                      <span className="muted small">{ev.node_name ?? ev.node_id}</span>
                    </div>
                  ))
                )}
              </div>
            </section>
          </div>
        </div>
      )}

      <MaintenanceSheet target={maintTarget} onClose={() => setMaintTarget(null)} />
      {testRun && (
        <MonthlyTestSheet probes={testRun.probes} initialIndex={testRun.startIdx} onClose={() => setTestRun(null)} />
      )}
    </section>
  );
}
