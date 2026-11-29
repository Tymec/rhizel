import type { Limits, SystemTargetView, TargetMetric, TargetsPut } from "@rhizel/shared";
import { useState } from "react";
import { Link } from "react-router";
import { useTargetList } from "../../api/careQueries";
import { usePutTargets } from "../../api/sensorQueries";
import { strings } from "../../strings";
import { NumberField } from "../fields";
import { Icon } from "../icons";
import { errorText } from "../SaveForm";
import { Sheet } from "../Sheet";

const T = strings.targets;
const W = strings.chart;
const fmt = (v: number) => String(Math.round(v * 100) / 100);
const range = (l: Limits, unit: string) =>
  l.min !== undefined && l.max !== undefined
    ? `${fmt(l.min)}–${fmt(l.max)}${unit ? ` ${unit}` : ""}`
    : l.max !== undefined
      ? `≤ ${fmt(l.max)}${unit ? ` ${unit}` : ""}`
      : l.min !== undefined
        ? `≥ ${fmt(l.min)}${unit ? ` ${unit}` : ""}`
        : T.notSet;

/** The system's targets (M5a design §1): where each comes from, edited in a sheet. */
export function TargetsCard({ systemId }: { systemId: string }) {
  const q = useTargetList(systemId);
  const [editing, setEditing] = useState(false);
  const list = (q.data ?? []).filter((t) => t.from !== "none");
  if (!q.data) return null;
  return (
    <section className="stack-tight" aria-label={T.title}>
      <div className="section-h">
        <h2>{T.title}</h2>
        <button type="button" className="link-button" onClick={() => setEditing(true)}>
          {T.edit}
        </button>
      </div>
      <div className="kit-card targets-card">
        {list.map((t) => {
          const unit = W.unit[t.metric];
          return (
            <div key={t.metric} className="sys-target-row">
              <span className="sys-target-name">{W.metric[t.metric]}</span>
              <span className="target-value">
                <b className="tabular">{range(t.limits, unit)}</b>{" "}
                {t.set_on ? (
                  <Link className="muted small" to={`/systems/${t.set_on.system_id}`}>
                    {T.setOn(t.set_on.name)}
                  </Link>
                ) : (
                  <span className="muted small">
                    {t.from === "plants"
                      ? T.fromPlants
                      : t.from === "yours"
                        ? T.yours
                        : t.limits.crit_max !== undefined
                          ? T.urgentAbove(t.limits.crit_max, unit)
                          : t.limits.crit_min !== undefined
                            ? T.urgentBelow(t.limits.crit_min, unit)
                            : null}
                  </span>
                )}
              </span>
            </div>
          );
        })}
      </div>
      {editing && <TargetsSheet systemId={systemId} list={q.data} onClose={() => setEditing(false)} />}
    </section>
  );
}

/** Metrics whose alerts come only from the grower's own limits (owner, M5a review G33). */
const AIR: readonly TargetMetric[] = ["air_c", "humidity_pct"];
type Draft = { min: string; max: string; crit_min: string; crit_max: string; reset: boolean };
const KEYS = ["min", "max", "crit_min", "crit_max"] as const;
const toDraft = (l: Limits): Draft => ({
  min: l.min === undefined ? "" : fmt(l.min),
  max: l.max === undefined ? "" : fmt(l.max),
  crit_min: l.crit_min === undefined ? "" : fmt(l.crit_min),
  crit_max: l.crit_max === undefined ? "" : fmt(l.crit_max),
  reset: false,
});
const num = (s: string) => (s.trim() === "" ? undefined : Number(s.replace(",", ".")));

function TargetsSheet({
  systemId,
  list,
  onClose,
}: {
  systemId: string;
  list: SystemTargetView[];
  onClose: () => void;
}) {
  const put = usePutTargets(systemId);
  const editable = list.filter((t) => !t.set_on);
  const shared = list.find((t) => t.set_on)?.set_on ?? null;
  const [drafts, setDrafts] = useState<Record<string, Draft>>(() =>
    Object.fromEntries(editable.map((t) => [t.metric, toDraft(t.limits)])),
  );
  const [error, setError] = useState<string | null>(null);
  const set = (m: TargetMetric, patch: Partial<Draft>) => setDrafts((d) => ({ ...d, [m]: { ...d[m]!, ...patch } }));

  const save = async () => {
    const body: TargetsPut = {};
    for (const t of editable) {
      const d = drafts[t.metric]!;
      if (d.reset) {
        body[t.metric] = null;
        continue;
      }
      const before = toDraft(t.limits);
      if (KEYS.every((k) => d[k] === before[k])) continue;
      const v = Object.fromEntries(KEYS.map((k) => [k, num(d[k])]).filter(([, x]) => x !== undefined));
      if (Object.values(v).some((x) => Number.isNaN(x))) return setError(T.notNumber(W.metric[t.metric]));
      if (v.min !== undefined && v.max !== undefined && v.min >= v.max) return setError(T.minAboveMax);
      body[t.metric] = v;
    }
    setError(null);
    if (!Object.keys(body).length) return onClose();
    try {
      await put.mutateAsync(body);
      onClose();
    } catch (err) {
      setError(errorText(err));
    }
  };

  return (
    <Sheet
      open
      title={T.sheet}
      onClose={onClose}
      footer={
        <button type="button" className="button-main" disabled={put.isPending} onClick={() => void save()}>
          {strings.actions.save}
        </button>
      }
    >
      <div className="stack">
        {shared && <p className="muted small">{T.sharedHint(shared.name)}</p>}
        {editable.map((t) => {
          const d = drafts[t.metric]!;
          const name = W.metric[t.metric];
          const unit = W.unit[t.metric];
          return (
            <fieldset key={t.metric} className="stack-tight target-edit">
              <legend className="field-label">{name}</legend>
              {d.reset ? (
                <p className="muted small">{T.willReset}</p>
              ) : (
                <>
                  <div className="field-pair">
                    <NumberField
                      decimal
                      label={`${name} ${T.min}`}
                      unit={unit}
                      value={d.min}
                      onChange={(min) => set(t.metric, { min })}
                    />
                    <NumberField
                      decimal
                      label={`${name} ${T.max}`}
                      unit={unit}
                      value={d.max}
                      onChange={(max) => set(t.metric, { max })}
                    />
                  </div>
                  <details className="target-urgent-fold">
                    <summary className="small">
                      <span>{T.alertLimits}</span>
                      <Icon name="down" size={14} className="target-fold-chevron" />
                    </summary>
                    <p className="muted small target-urgent-hint">{T.alertLimitsHint}</p>
                    <div className="field-pair">
                      <NumberField
                        decimal
                        label={`${name} ${T.critMin}`}
                        unit={unit}
                        value={d.crit_min}
                        onChange={(crit_min) => set(t.metric, { crit_min })}
                      />
                      <NumberField
                        decimal
                        label={`${name} ${T.critMax}`}
                        unit={unit}
                        value={d.crit_max}
                        onChange={(crit_max) => set(t.metric, { crit_max })}
                      />
                    </div>
                  </details>
                </>
              )}
              {t.from === "yours" && !d.reset && (
                <button
                  type="button"
                  className="link-button target-reset"
                  onClick={() => set(t.metric, { reset: true })}
                >
                  {AIR.includes(t.metric) ? T.clearOwn(name) : T.backToPlants(name)}
                </button>
              )}
              {AIR.includes(t.metric) && t.from !== "yours" && <p className="muted small">{T.airOwnOnly}</p>}
              {t.metric === "water_c" && t.from === "built_in" && <p className="muted small">{T.builtIn}</p>}
            </fieldset>
          );
        })}
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
      </div>
    </Sheet>
  );
}
