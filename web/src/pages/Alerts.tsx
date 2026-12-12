import { useId, useState } from "react";
import { useSystems } from "../api/queries";
import { useAlerts } from "../api/sensorQueries";
import { TopBar } from "../components/kit";
import { useMoreBack } from "../components/moreBack";
import { loadErrorText } from "../components/SaveForm";
import { Skeleton } from "../components/Skeleton";
import { AlertRow } from "../components/sensors/AlertRow";
import { strings } from "../strings";

const T = strings.alerts;

/** Every alert (M5a design §6): open first, then the last 30 days, by system. */
export function Alerts() {
  const back = useMoreBack();
  const [system, setSystem] = useState("");
  const filterId = useId();
  const q = useAlerts(system ? { system_id: system } : {});
  const systems = (useSystems().data ?? []).filter((s) => s.status !== "retired");
  const list = q.data ?? [];
  const open = list.filter((a) => !a.closed_at);
  const closed = list.filter((a) => a.closed_at);
  return (
    <section className="page page-narrow stack">
      <TopBar backTo={back.backTo} backLabel={back.backLabel} title={T.title} />
      <header className="page-head">
        <div className="page-head-main">
          <h1>{T.title}</h1>
        </div>
        <div className="page-head-actions">
          <label className="visually-hidden" htmlFor={filterId}>
            {T.filter}
          </label>
          <select id={filterId} className="alerts-filter" value={system} onChange={(e) => setSystem(e.target.value)}>
            <option value="">{T.allSystems}</option>
            {systems.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </div>
      </header>
      {!q.data ? (
        // A failed load says so; it never stays a skeleton.
        q.error ? (
          <p className="form-error" role="alert">
            {loadErrorText(q.error)}
          </p>
        ) : (
          <Skeleton kind="rows" rows={4} />
        )
      ) : (
        <>
          <section className="stack-tight" aria-label={T.open(open.length)}>
            <div className="section-h">
              <h2>{T.openHeading}</h2>
              <span className="section-count">{open.length}</span>
            </div>
            {open.length ? (
              <div className="kit-card">
                <ul className="alert-list">
                  {open.map((a) => (
                    <AlertRow key={a.id} a={a} />
                  ))}
                </ul>
              </div>
            ) : (
              <div className="kit-card alerts-empty">
                <p className="muted">{T.none}</p>
              </div>
            )}
          </section>
          <section className="stack-tight" aria-label={T.recent}>
            <div className="section-h">
              <h2>{T.recent}</h2>
              {closed.length > 0 && <span className="section-count">{closed.length}</span>}
            </div>
            {closed.length ? (
              <div className="kit-card">
                <ul className="alert-list">
                  {closed.map((a) => (
                    <AlertRow key={a.id} a={a} />
                  ))}
                </ul>
              </div>
            ) : (
              <div className="kit-card alerts-empty">
                <p className="muted">{T.noneRecent}</p>
              </div>
            )}
          </section>
        </>
      )}
    </section>
  );
}
