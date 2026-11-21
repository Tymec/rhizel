import type { SystemView } from "@hydrocore/shared";
import { Link, useParams } from "react-router";
import { useCreateRack, useLocation, useRacks, useSystems } from "../api/queries";
import { TextField } from "../components/fields";
import { errorText, SaveForm } from "../components/SaveForm";
import { strings } from "../strings";

function SystemList({ systems }: { systems: SystemView[] }) {
  return (
    <ul className="list">
      {systems.map((s) => (
        <li key={s.id}>
          <Link to={`/systems/${s.id}`} className="list-item">
            <span>{s.name}</span>
            <span className="muted small">
              {strings.systemTypes[s.type]} · {strings.statuses[s.status]}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

export function Room() {
  const { locationId = "" } = useParams();
  const room = useLocation(locationId);
  const racks = useRacks(locationId);
  const systems = useSystems({ location_id: locationId });
  const createRack = useCreateRack();

  if (!room.data) return <p className="page muted">{room.error ? errorText(room.error) : strings.loading}</p>;
  const all = systems.data ?? [];
  const loose = all.filter((s) => !s.rack_id);

  return (
    <section className="page stack">
      <p className="muted small">
        <Link to="/places">{strings.pages.places}</Link>
      </p>
      <h1>{room.data.name}</h1>

      {racks.data?.map((r) => {
        const inRack = all.filter((s) => s.rack_id === r.id);
        return (
          <div key={r.id} className="card">
            <h2>{r.name}</h2>
            {inRack.length ? <SystemList systems={inRack} /> : <p className="muted small">{strings.places.emptyRack}</p>}
            <Link className="button" to={`/systems/new?location_id=${locationId}&rack_id=${r.id}`}>
              {strings.places.addSystem}
            </Link>
          </div>
        );
      })}

      <div className="card">
        <h2>{strings.places.freeStanding}</h2>
        {loose.length ? <SystemList systems={loose} /> : <p className="muted small">{strings.places.noSystems}</p>}
        <Link className="button primary" to={`/systems/new?location_id=${locationId}`}>
          {strings.places.addSystem}
        </Link>
      </div>

      <details className="card">
        <summary>{strings.places.addRack}</summary>
        <SaveForm
          initial={{ name: "" }}
          canSubmit={(v) => v.name.trim() !== ""}
          onSave={(v) => createRack.mutateAsync({ location_id: locationId, name: v.name.trim() })}
          render={(v, set) => <TextField label={strings.places.rackName} value={v.name} onChange={(name) => set({ name })} />}
        />
      </details>
    </section>
  );
}
