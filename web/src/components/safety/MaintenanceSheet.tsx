import {
  MAINTENANCE_MAX_MINUTES,
  MAINTENANCE_PRESETS_MIN,
  type SafetyNodeView,
  type SafetyProbeView,
} from "@rhizel/shared";
import { useEffect, useMemo, useState } from "react";
import { useSafety, useSafetyMaintenance } from "../../api/safetyQueries";
import { strings } from "../../strings";
import { useWide } from "../../useWide";
import { errorText } from "../SaveForm";
import { Sheet } from "../Sheet";
import { useToast } from "../Toast";
import { formatCountdown, useNowMs } from "./timeFormat";

const S = strings.safety.sheet;

export type MaintenanceTarget = {
  node: SafetyNodeView;
  probes: SafetyProbeView[];
  initialScope: string;
};

/**
 * Start, extend (up to 4 h max, WS-MNT-03), or end timed Maintenance Mode.
 * Floor sentinels are excluded from scopes (WS-MNT-01).
 */
export function MaintenanceSheet({ target, onClose }: { target: MaintenanceTarget | null; onClose: () => void }) {
  const wide = useWide();
  const safety = useSafety(Boolean(target));
  const maint = useSafetyMaintenance();
  const toast = useToast();
  const [scope, setScope] = useState(target?.initialScope ?? "");
  const [minutes, setMinutes] = useState<number>(30);

  useEffect(() => {
    if (target) {
      setScope(target.initialScope);
      setMinutes(30);
    }
  }, [target]);

  // Prefer live safety query snapshot so countdown, remMin and 4 h cap update immediately after extend.
  const liveNode =
    target && safety.data
      ? ([...safety.data.racks.flatMap((r) => r.nodes), ...safety.data.unassigned_nodes].find(
          (n) => n.id === target.node.id,
        ) ?? target.node)
      : (target?.node ?? null);
  const liveProbes =
    target && safety.data ? safety.data.probes.filter((p) => p.node_id === target.node.id) : (target?.probes ?? []);

  // Sync scope when target changes.
  const effectiveScope = target ? scope || target.initialScope : "";
  const activeEntry = liveNode?.maintenance.find((m) => m.scope === effectiveScope) ?? null;
  const nowMs = useNowMs(Boolean(target && activeEntry));

  const scopeOptions = useMemo(() => {
    if (!target) return [];
    const mutable = liveProbes.filter((p) => !p.floor_sentinel && p.can_mute);
    const t1Count = mutable.filter((p) => p.kind === "tray").length;
    const opts: { value: string; label: string }[] = mutable.map((p) => ({
      value: p.entity_id,
      label: p.label,
    }));
    if (t1Count > 1) {
      opts.splice(1, 0, { value: "all_t1", label: `All T1 trays (${t1Count})` });
    }
    return opts;
  }, [target, liveProbes]);

  if (!target || !liveNode) return null;

  const selectedProbe = liveProbes.find((p) => p.entity_id === effectiveScope) ?? null;
  const remMin = activeEntry ? Math.max(0, Math.ceil((new Date(activeEntry.until).getTime() - nowMs) / 60_000)) : 0;
  const atCap = remMin >= MAINTENANCE_MAX_MINUTES - 5;

  const submit = (nextMin: number, successMsg: string, closeAfter = true) => {
    maint.mutate(
      { nodeId: target.node.id, scope: effectiveScope, minutes: Math.min(MAINTENANCE_MAX_MINUTES, nextMin) },
      {
        onSuccess: () => {
          toast.show(successMsg);
          if (closeAfter) onClose();
        },
        onError: (err) => toast.show(errorText(err)),
      },
    );
  };

  const sub = [target.node.rack_name, target.node.name ?? target.node.id].filter(Boolean).join(" · ");

  return (
    <Sheet
      open
      title={activeEntry ? (selectedProbe?.label ?? S.maintTitle) : S.maintTitle}
      sub={sub}
      closeLabel={activeEntry ? "Close" : "Cancel"}
      onClose={onClose}
      footer={
        activeEntry ? (
          wide ? (
            <>
              <button type="button" className="button-soft" onClick={onClose}>
                Close
              </button>
              <button
                type="button"
                className="button-danger safety-foot-btn"
                disabled={maint.isPending}
                onClick={() => submit(0, "Maintenance ended")}
              >
                {S.maintEnd}
              </button>
            </>
          ) : (
            <button
              type="button"
              className="button-danger"
              disabled={maint.isPending}
              onClick={() => submit(0, "Maintenance ended")}
            >
              {S.maintEnd}
            </button>
          )
        ) : wide ? (
          <>
            <button type="button" className="button-soft" onClick={onClose}>
              Cancel
            </button>
            <button
              type="button"
              className="button-main"
              disabled={maint.isPending || !effectiveScope}
              onClick={() => submit(minutes, `Maintenance started (${minutes} min)`)}
            >
              {S.maintStart(minutes)}
            </button>
          </>
        ) : (
          <button
            type="button"
            className="button-main"
            disabled={maint.isPending || !effectiveScope}
            onClick={() => submit(minutes, `Maintenance started (${minutes} min)`)}
          >
            {S.maintStart(minutes)}
          </button>
        )
      }
    >
      <div className="stack">
        {activeEntry ? (
          <>
            <div className="safety-notice" data-tone="warn">
              <strong className="tabular">{formatCountdown(activeEntry.until, nowMs)} left</strong>
              {" · "}
              {selectedProbe?.wet
                ? "Probe currently reads Wet — wipe dry before ending."
                : "Probe currently reads Dry."}{" "}
              {S.maintActiveNotice}
            </div>
            <div className="stack-tight">
              <span className="step-of">Extend timer (max 4 h)</span>
              <div className="chips">
                <button
                  type="button"
                  className="chip-button"
                  disabled={maint.isPending || atCap}
                  onClick={() => submit(Math.min(MAINTENANCE_MAX_MINUTES, remMin + 30), "Extended by 30 min", false)}
                >
                  {S.maintExtend30}
                </button>
                <button
                  type="button"
                  className="chip-button"
                  disabled={maint.isPending || atCap}
                  onClick={() => submit(Math.min(MAINTENANCE_MAX_MINUTES, remMin + 60), "Extended by 1 hour", false)}
                >
                  {S.maintExtend60}
                </button>
                {atCap && <span className="muted small">{S.maintMaxCap}</span>}
              </div>
            </div>
          </>
        ) : (
          <>
            <div className="stack-tight">
              <span className="step-of">{S.maintScopeLabel}</span>
              <div className="chips">
                {scopeOptions.map((o) => (
                  <button
                    key={o.value}
                    type="button"
                    className="chip-button"
                    aria-pressed={effectiveScope === o.value}
                    onClick={() => setScope(o.value)}
                  >
                    {o.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="stack-tight">
              <span className="step-of">{S.maintDurationLabel}</span>
              <div className="chips">
                {MAINTENANCE_PRESETS_MIN.map((m) => (
                  <button
                    key={m}
                    type="button"
                    className="chip-button tabular"
                    aria-pressed={minutes === m}
                    onClick={() => setMinutes(m)}
                  >
                    {m >= 60 ? `${m / 60} ${m === 60 ? "hour" : "hours"}` : `${m} min`}
                  </button>
                ))}
              </div>
            </div>
            <div className="safety-notice">{S.maintNotice}</div>
          </>
        )}
      </div>
    </Sheet>
  );
}
