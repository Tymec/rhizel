import { Link } from "react-router";
import { useCreateLocation, useLocations, useSystems } from "../api/queries";
import { TextField } from "../components/fields";
import { errorText, SaveForm } from "../components/SaveForm";
import { strings } from "../strings";

export function Places() {
  const locations = useLocations();
  const systems = useSystems();
  const create = useCreateLocation();
  const count = (id: string) => systems.data?.filter((s) => s.location_id === id).length ?? 0;

  return (
    <section className="page stack">
      <h1>{strings.pages.places}</h1>
      {locations.error && <p className="form-error">{errorText(locations.error)}</p>}
      {locations.data?.length === 0 && <p className="muted">{strings.places.noRooms}</p>}
      <ul className="list">
        {locations.data?.map((l) => (
          <li key={l.id}>
            <Link to={`/places/${l.id}`} className="list-item">
              <span>{l.name}</span>
              <span className="muted small">{strings.places.systemsCount(count(l.id))}</span>
            </Link>
          </li>
        ))}
      </ul>
      <details className="card">
        <summary>{strings.places.addRoom}</summary>
        <SaveForm
          initial={{ name: "" }}
          canSubmit={(v) => v.name.trim() !== ""}
          onSave={(v) => create.mutateAsync({ name: v.name.trim() })}
          render={(v, set) => <TextField label={strings.places.roomName} value={v.name} onChange={(name) => set({ name })} />}
        />
      </details>
    </section>
  );
}
