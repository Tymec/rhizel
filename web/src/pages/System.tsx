import { siteKeys, type SystemView } from "@hydrocore/shared";
import { useState } from "react";
import { Link, useParams } from "react-router";
import { useChangeLayout, useLeakTest, usePatchSystem, useRetireSystem, useSystem } from "../api/queries";
import { TextArea, TextField } from "../components/fields";
import { errorText, SaveForm } from "../components/SaveForm";
import { FitErrors, fitErrors, LayoutFields, layoutDraft, SiteMap, toLayout } from "../components/systemForm";
import { strings } from "../strings";

export function System() {
  const { id = "" } = useParams();
  const system = useSystem(id);
  if (!system.data) return <p className="page muted">{system.error ? errorText(system.error) : strings.loading}</p>;
  const s = system.data;
  const retired = s.status === "retired";

  return (
    <section className="page stack">
      <header>
        <p className="muted small">
          <Link to={`/places/${s.location_id}`}>{strings.pages.places}</Link>
        </p>
        <h1>{s.name}</h1>
        <p className="chips">
          <span className={`chip chip-${s.status}`}>{strings.statuses[s.status]}</span>
          <span className="chip">{strings.systemTypes[s.type]}</span>
          <span className="chip">
            {strings.waterRisk.label}: {strings.waterRisk.levels[s.water_risk]}
          </span>
        </p>
      </header>

      {!retired && <LeakTestCard s={s} />}

      <div className="card">
        <h2>{strings.system.sites}</h2>
        <SiteMap layout={s.layout} keys={s.sites.filter((x) => x.status === "active").map((x) => x.site_key)} />
      </div>

      {!retired && (
        <>
          <EditCard s={s} />
          <RiskCard s={s} />
          <LayoutCard s={s} />
          <RetireCard s={s} />
        </>
      )}
    </section>
  );
}

function LeakTestCard({ s }: { s: SystemView }) {
  const leakTest = useLeakTest(s.id);
  const [ownAlarm, setOwnAlarm] = useState(false);
  const needsAlarm = s.water_risk === "static" && !s.rack_id;

  if (s.status === "active" && s.leak_test?.stale) {
    return (
      <p className="card warning" role="status">
        {strings.leakTest.staleWarning}
      </p>
    );
  }
  if (s.status !== "commissioning" || s.water_risk !== "static") return null;

  return (
    <div className="card">
      <h2>{strings.leakTest.title}</h2>
      <p>{strings.leakTest.instructions}</p>
      {needsAlarm && (
        <label className="check">
          <input type="checkbox" checked={ownAlarm} onChange={(e) => setOwnAlarm(e.target.checked)} />
          <span>{strings.leakTest.ownAlarm}</span>
        </label>
      )}
      {leakTest.error && (
        <p className="form-error" role="alert">
          {errorText(leakTest.error)}
        </p>
      )}
      <button
        type="button"
        className="button primary"
        disabled={leakTest.isPending || (needsAlarm && !ownAlarm)}
        onClick={() => leakTest.mutate(needsAlarm ? { own_alarm: true } : {})}
      >
        {strings.leakTest.markPassed}
      </button>
    </div>
  );
}

function EditCard({ s }: { s: SystemView }) {
  const patch = usePatchSystem(s.id);
  return (
    <details className="card">
      <summary>{strings.system.edit}</summary>
      <SaveForm
        key={`${s.name}|${s.notes ?? ""}`}
        initial={{ name: s.name, notes: s.notes ?? "" }}
        canSubmit={(v) => v.name.trim() !== ""}
        onSave={(v) => patch.mutateAsync({ name: v.name.trim(), notes: v.notes.trim() || null })}
        render={(v, set) => (
          <>
            <TextField label={strings.system.name} value={v.name} onChange={(name) => set({ ...v, name })} />
            <TextArea label={strings.system.notes} value={v.notes} onChange={(notes) => set({ ...v, notes })} />
          </>
        )}
      />
    </details>
  );
}

/** v1 offers only "static" as an override; `active` comes with M7. */
function RiskCard({ s }: { s: SystemView }) {
  const patch = usePatchSystem(s.id);
  if (s.water_risk_override === null && s.water_risk !== "none") return null;
  const raising = s.water_risk_override === null;
  return (
    <div className="card">
      <p className="muted small">{strings.risk.treatHigherHint}</p>
      {patch.error && (
        <p className="form-error" role="alert">
          {errorText(patch.error)}
        </p>
      )}
      <button
        type="button"
        className="button"
        disabled={patch.isPending}
        onClick={() => patch.mutate({ water_risk_override: raising ? "static" : null })}
      >
        {raising ? strings.risk.treatHigher : strings.risk.clearOverride}
      </button>
    </div>
  );
}

function LayoutCard({ s }: { s: SystemView }) {
  const change = useChangeLayout(s.id);
  const [confirming, setConfirming] = useState(false);
  const active = s.sites.filter((x) => x.status === "active").map((x) => x.site_key);

  return (
    <details className="card">
      <summary>{strings.layout.change}</summary>
      <SaveForm
        key={JSON.stringify(s.layout)}
        initial={layoutDraft(s.layout)}
        submitLabel={confirming ? strings.layout.confirm : strings.layout.change}
        canSubmit={(d) => {
          const layout = toLayout(d);
          return layout !== null && fitErrors(s.container, layout).length === 0;
        }}
        onSave={async (d) => {
          if (!confirming) {
            setConfirming(true);
            return;
          }
          await change.mutateAsync(toLayout(d)!);
          setConfirming(false);
        }}
        render={(d, set) => {
          const layout = toLayout(d);
          const removed = layout ? active.filter((k) => !siteKeys(layout).includes(k)) : [];
          return (
            <>
              <LayoutFields
                draft={d}
                set={(next) => {
                  setConfirming(false);
                  set(next);
                }}
              />
              <FitErrors errors={fitErrors(s.container, layout)} />
              {confirming && (
                <p className={removed.length ? "warning" : "muted"} role="status">
                  {removed.length ? strings.layout.confirmRemoval(removed) : strings.layout.noRemoval}
                </p>
              )}
            </>
          );
        }}
      />
    </details>
  );
}

function RetireCard({ s }: { s: SystemView }) {
  const retire = useRetireSystem(s.id);
  const [confirming, setConfirming] = useState(false);
  return (
    <div className="card">
      {retire.error && (
        <p className="form-error" role="alert">
          {errorText(retire.error)}
        </p>
      )}
      {confirming ? (
        <>
          <p>{strings.retire.confirm}</p>
          <div className="form-actions">
            <button type="button" className="button danger" disabled={retire.isPending} onClick={() => retire.mutate()}>
              {strings.retire.yes}
            </button>
            <button type="button" className="button" onClick={() => setConfirming(false)}>
              {strings.actions.cancel}
            </button>
          </div>
        </>
      ) : (
        <button type="button" className="button" onClick={() => setConfirming(true)}>
          {strings.retire.action}
        </button>
      )}
    </div>
  );
}
