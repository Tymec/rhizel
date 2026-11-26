import type { SystemView } from "@rhizel/shared";
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { useEquipment } from "../api/gearQueries";
import { useCreateRack, useDeleteLocation, useLocation, useRacks, useSystems, useVessels } from "../api/queries";
import { useSingleFlight } from "../api/singleFlight";
import { TextField } from "../components/fields";
import { EquipmentCard } from "../components/gear/EquipmentCard";
import { errorText, SaveForm } from "../components/SaveForm";
import { Skeleton } from "../components/Skeleton";
import { strings } from "../strings";
import { useWide } from "../useWide";

function SystemList({ systems }: { systems: SystemView[] }) {
  return (
    <ul className="list">
      {systems.map((s) => (
        <li key={s.id}>
          <Link to={`/systems/${s.id}`} className="list-item">
            <span>
              {s.name}
              {s.is_test && <span className="badge badge-plain node-sim">{strings.nodes.testBadge}</span>}
            </span>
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
  const vessels = useVessels({ location_id: locationId });
  // Same query as the card, so it is fetched once; retired equipment also keeps the room from being deleted.
  const wide = useWide();
  const equipment = useEquipment({ location_id: locationId, include_retired: true });

  if (!room.data) return room.error ? <p className="page muted">{errorText(room.error)}</p> : <Skeleton kind="page" />;
  const all = systems.data ?? [];
  const loose = all.filter((s) => !s.rack_id);

  return (
    <section className="page stack">
      <p className="muted small">
        <Link to="/places">{strings.pages.places}</Link>
      </p>
      <h1>{room.data.name}</h1>

      {wide ? (
        <div className="room-cols">
          <div className="stack">
            {racks.data?.map((r) => {
              const inRack = all.filter((s) => s.rack_id === r.id);
              return (
                <div key={r.id} className="card">
                  <h2>{r.name}</h2>
                  {inRack.length ? (
                    <SystemList systems={inRack} />
                  ) : (
                    <p className="muted small">{strings.places.emptyRack}</p>
                  )}
                  <Link className="button-soft as-link" to={`/systems/new?location_id=${locationId}&rack_id=${r.id}`}>
                    {strings.places.addSystem}
                  </Link>
                </div>
              );
            })}

            <div className="card">
              <h2>{strings.places.freeStanding}</h2>
              {loose.length ? (
                <SystemList systems={loose} />
              ) : (
                <p className="muted small">{strings.places.noSystems}</p>
              )}
              <Link className="button-main as-link" to={`/systems/new?location_id=${locationId}`}>
                {strings.places.addSystem}
              </Link>
            </div>

            {(vessels.data?.length ?? 0) > 0 && (
              <div className="card">
                <h2>{strings.places.vessels}</h2>
                <ul className="list">
                  {vessels.data!.map((v) => (
                    <li key={v.id}>
                      <Link to={`/vessels/${v.id}`} className="list-item">
                        <span>{v.name}</span>
                        <span className="muted small">{strings.propagation.kinds[v.kind]}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <details className="card">
              <summary>{strings.places.addRack}</summary>
              <SaveForm
                initial={{ name: "" }}
                canSubmit={(v) => v.name.trim() !== ""}
                onSave={(v) => createRack.mutateAsync({ location_id: locationId, name: v.name.trim() })}
                render={(v, set) => (
                  <TextField label={strings.places.rackName} value={v.name} onChange={(name) => set({ name })} />
                )}
              />
            </details>
          </div>
          <div className="stack">
            <EquipmentCard variant="room" locationId={locationId} roomName={room.data.name} />
          </div>
        </div>
      ) : (
        <>
          {racks.data?.map((r) => {
            const inRack = all.filter((s) => s.rack_id === r.id);
            return (
              <div key={r.id} className="card">
                <h2>{r.name}</h2>
                {inRack.length ? (
                  <SystemList systems={inRack} />
                ) : (
                  <p className="muted small">{strings.places.emptyRack}</p>
                )}
                <Link className="button-soft as-link" to={`/systems/new?location_id=${locationId}&rack_id=${r.id}`}>
                  {strings.places.addSystem}
                </Link>
              </div>
            );
          })}

          <div className="card">
            <h2>{strings.places.freeStanding}</h2>
            {loose.length ? <SystemList systems={loose} /> : <p className="muted small">{strings.places.noSystems}</p>}
            <Link className="button-main as-link" to={`/systems/new?location_id=${locationId}`}>
              {strings.places.addSystem}
            </Link>
          </div>

          <EquipmentCard variant="room" locationId={locationId} roomName={room.data.name} />
          {(vessels.data?.length ?? 0) > 0 && (
            <div className="card">
              <h2>{strings.places.vessels}</h2>
              <ul className="list">
                {vessels.data!.map((v) => (
                  <li key={v.id}>
                    <Link to={`/vessels/${v.id}`} className="list-item">
                      <span>{v.name}</span>
                      <span className="muted small">{strings.propagation.kinds[v.kind]}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <details className="card">
            <summary>{strings.places.addRack}</summary>
            <SaveForm
              initial={{ name: "" }}
              canSubmit={(v) => v.name.trim() !== ""}
              onSave={(v) => createRack.mutateAsync({ location_id: locationId, name: v.name.trim() })}
              render={(v, set) => (
                <TextField label={strings.places.rackName} value={v.name} onChange={(name) => set({ name })} />
              )}
            />
          </details>
        </>
      )}

      {racks.data && systems.data && vessels.data && equipment.data && (
        <DeleteRoom
          id={locationId}
          name={room.data.name}
          empty={!racks.data.length && !systems.data.length && !vessels.data.length && !equipment.data.length}
        />
      )}
    </section>
  );
}

/** Only an empty room can go; the server also refuses one with retired systems or archived vessels and says why. */
function DeleteRoom({ id, name, empty }: { id: string; name: string; empty: boolean }) {
  const del = useSingleFlight(useDeleteLocation());
  const navigate = useNavigate();
  const [asking, setAsking] = useState(false);
  if (!empty) return <p className="muted small">{strings.places.deleteRoomBlocked}</p>;
  if (!asking)
    return (
      <button type="button" className="button-danger" onClick={() => setAsking(true)}>
        {strings.places.deleteRoom}
      </button>
    );
  return (
    <div className="card stack-tight">
      <p>{strings.places.deleteRoomAsk(name)}</p>
      {del.error && (
        <p className="form-error" role="alert">
          {errorText(del.error)}
        </p>
      )}
      <button
        type="button"
        className="button-danger"
        disabled={del.isPending}
        onClick={() => del.mutate(id, { onSuccess: () => navigate("/places", { replace: true }) })}
      >
        {strings.places.deleteRoomConfirm}
      </button>
      <button type="button" className="button-soft" onClick={() => setAsking(false)}>
        {strings.actions.cancel}
      </button>
    </div>
  );
}
