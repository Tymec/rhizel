import { useState } from "react";
import { useSystems } from "../api/queries";
import { useAlerts } from "../api/sensorQueries";
import { SelectField } from "../components/fields";
import { TopBar } from "../components/kit";
import { Skeleton } from "../components/Skeleton";
import { AlertRow } from "../components/sensors/AlertRow";
import { strings } from "../strings";

const T = strings.alerts;

/** Every alert (M5a design §6): open first, then the last 30 days, by system. */
export function Alerts() {
  const [system, setSystem] = useState("");
  const q = useAlerts(system ? { system_id: system } : {});
  const systems = (useSystems().data ?? []).filter((s) => s.status !== "retired");
  const list = q.data ?? [];
  const open = list.filter((a) => !a.closed_at);
  const closed = list.filter((a) => a.closed_at);
  return (
    <section className="page stack">
      <TopBar backTo="/" backLabel={strings.nav.today} title={T.title} />
      <header className="page-head alerts-head">
        <div className="page-head-main">
          <h1>{T.title}</h1>
        </div>
        <SelectField label={T.filter} value={system} onChange={setSystem}>
          <option value="">{T.allSystems}</option>
          {systems.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </SelectField>
      </header>
      {!q.data ? (
        <Skeleton kind="rows" rows={4} />
      ) : (
        <>
          <section className="kit-card kit-card-pad stack-tight" aria-label={T.open(open.length)}>
            <h2 className="section-title">{T.open(open.length)}</h2>
            {open.length ? (
              <ul className="alert-list">
                {open.map((a) => (
                  <AlertRow key={a.id} a={a} />
                ))}
              </ul>
            ) : (
              <p className="muted">{T.none}</p>
            )}
          </section>
          <section className="kit-card kit-card-pad stack-tight" aria-label={T.recent}>
            <h2 className="section-title">{T.recent}</h2>
            {closed.length ? (
              <ul className="alert-list">
                {closed.map((a) => (
                  <AlertRow key={a.id} a={a} />
                ))}
              </ul>
            ) : (
              <p className="muted">{T.noneRecent}</p>
            )}
          </section>
        </>
      )}
    </section>
  );
}
