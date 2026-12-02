import {
  type BindingInput,
  type BindingTargetType,
  type EntityView,
  isRiskyEntity,
  type NodeView,
  type SystemView,
} from "@rhizel/shared";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";
import { apiFetch } from "../../api/client";
import { useNotify } from "../../api/notifyQueries";
import { useSystems } from "../../api/queries";
import { Badge } from "../kit";
import { sensorName } from "./nodeWords";

type RackRow = { id: string; name: string };

const WATER_CLASSES = new Set(["ph", "ec", "tds", "water_level"]);

/** Default binding target for one entity given a quick-picked system. */
export function defaultBindingFor(e: EntityView, sys: SystemView): BindingInput {
  const isWater =
    (e.class !== null && WATER_CLASSES.has(e.class)) || (e.class === "temperature" && e.id.startsWith("water"));
  if (isWater && sys.reservoir?.id) {
    return { entity_id: e.id, target_type: "reservoir", target_id: sys.reservoir.id, role: e.id };
  }
  return { entity_id: e.id, target_type: "system", target_id: sys.id, role: e.id };
}

export function useAllRacks() {
  return useQuery({ queryKey: ["racks", "all"], queryFn: () => apiFetch<RackRow[]>("/api/racks") });
}

/** Shared per-entity binding picker used in AdoptSheet (step 2) and BindingsSheet. */
export function BindingsEditor({
  node,
  bindings,
  onChange,
}: {
  node: NodeView;
  bindings: Record<string, BindingInput | null>;
  onChange: (next: Record<string, BindingInput | null>) => void;
}) {
  const systems = (useSystems().data ?? []).filter((s) => s.status !== "retired" && (!node.simulated || s.is_test));
  const racks = useAllRacks().data ?? [];
  const notify = useNotify();
  const liveEntities = node.entities.filter((e) => !e.gone);

  const bindsRisky = liveEntities.some(
    (e) => bindings[e.id] && isRiskyEntity({ kind: e.kind, class: e.class ?? undefined }),
  );
  const pushMissing = bindsRisky && notify.data !== undefined && !notify.data.push_ready;

  const quickPick = (sysId: string) => {
    const sys = systems.find((s) => s.id === sysId);
    if (!sys) return;
    const next: Record<string, BindingInput | null> = {};
    for (const e of liveEntities) {
      next[e.id] = defaultBindingFor(e, sys);
    }
    onChange(next);
  };

  const setOne = (e: EntityView, encoded: string) => {
    if (!encoded) {
      onChange({ ...bindings, [e.id]: null });
      return;
    }
    const [targetType, targetId] = encoded.split(":") as [BindingTargetType, string];
    onChange({
      ...bindings,
      [e.id]: { entity_id: e.id, target_type: targetType, target_id: targetId, role: e.id },
    });
  };

  return (
    <div className="stack">
      {systems.length > 0 && (
        <label className="field">
          <span className="field-label">Quick-fill all sensors from system</span>
          <select
            className="field-input"
            defaultValue=""
            onChange={(ev) => {
              if (ev.target.value) quickPick(ev.target.value);
            }}
          >
            <option value="">Pick a system to auto-fill…</option>
            {systems.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
                {s.is_test ? " (Test)" : ""}
              </option>
            ))}
          </select>
        </label>
      )}

      {pushMissing && (
        <p role="alert" className="notice-warn small">
          Leak sensors and water movers require a tested Urgent notification channel (WS-ALR-05).{" "}
          <Link to="/settings/notifications">Set up notifications</Link>
        </p>
      )}

      <div className="kit-card">
        {liveEntities.map((e) => {
          const cur = bindings[e.id];
          const val = cur ? `${cur.target_type}:${cur.target_id}` : "";
          const risky = isRiskyEntity({ kind: e.kind, class: e.class ?? undefined });
          return (
            <div key={e.id} className="kit-row node-binding-row">
              <span className="kit-row-main">
                <span className="kit-row-title">
                  {sensorName(e)} {risky && <Badge tone="warn">Safety</Badge>}
                </span>
                <span className="kit-row-sub muted small">{e.id}</span>
              </span>
              <select
                aria-label={`Target for ${sensorName(e)}`}
                className="field-input node-binding-select"
                value={val}
                onChange={(ev) => setOne(e, ev.target.value)}
              >
                <option value="">Leave unbound</option>
                {systems.length > 0 && (
                  <optgroup label="Systems & reservoirs">
                    {systems.map((s) => {
                      const isWater =
                        (e.class !== null && WATER_CLASSES.has(e.class)) ||
                        (e.class === "temperature" && e.id.startsWith("water"));
                      const targetKey = isWater && s.reservoir?.id ? `reservoir:${s.reservoir.id}` : `system:${s.id}`;
                      return (
                        <option key={s.id} value={targetKey}>
                          {s.name}
                          {isWater && s.reservoir?.id ? " (reservoir)" : ""}
                        </option>
                      );
                    })}
                  </optgroup>
                )}
                {racks.length > 0 && (
                  <optgroup label="Racks">
                    {racks.map((r) => (
                      <option key={r.id} value={`rack:${r.id}`}>
                        {r.name}
                      </option>
                    ))}
                  </optgroup>
                )}
              </select>
            </div>
          );
        })}
      </div>
    </div>
  );
}
