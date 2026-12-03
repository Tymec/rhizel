import type { SystemView } from "@rhizel/shared";
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { useEquipment } from "../api/gearQueries";
import { useCreateRack, useDeleteLocation, useLocation, useRacks, useSystems, useVessels } from "../api/queries";
import { useSingleFlight } from "../api/singleFlight";
import { MoneyCard } from "../components/costs/MoneyCard";
import { TextField } from "../components/fields";
import { EquipmentCard } from "../components/gear/EquipmentCard";
import { Icon } from "../components/icons";
import { Card, EmptyBox, Row, TopBar } from "../components/kit";
import { errorText, loadErrorText, SaveForm } from "../components/SaveForm";
import { Sheet } from "../components/Sheet";
import { Skeleton } from "../components/Skeleton";
import { strings } from "../strings";
import { useWide } from "../useWide";

function SystemRows({ systems }: { systems: SystemView[] }) {
  return (
    <Card>
      {systems.map((s) => (
        <Row
          key={s.id}
          to={`/systems/${s.id}`}
          title={
            <>
              {s.name}
              {s.is_test && <span className="badge badge-plain node-sim">{strings.nodes.testBadge}</span>}
            </>
          }
          sub={`${strings.systemTypes[s.type]} · ${strings.statuses[s.status]}`}
          chevron
        />
      ))}
    </Card>
  );
}

const addSystem = (to: string) => (
  <Link to={to} className="text-button">
    <Icon name="plus" size={16} />
    {strings.places.addSystem}
  </Link>
);

export function Room() {
  const { locationId = "" } = useParams();
  const room = useLocation(locationId);
  const racks = useRacks(locationId);
  const systems = useSystems({ location_id: locationId });
  const createRack = useCreateRack();
  const vessels = useVessels({ location_id: locationId });
  const [addingRack, setAddingRack] = useState(false);
  const wide = useWide();
  // Same query as the card, so it is fetched once; retired equipment also keeps the room from being deleted.
  const equipment = useEquipment({ location_id: locationId, include_retired: true });

  if (!room.data)
    return room.error ? <p className="page muted">{loadErrorText(room.error)}</p> : <Skeleton kind="page" />;
  const all = systems.data ?? [];
  const loose = all.filter((s) => !s.rack_id);
  const ves = vessels.data ?? [];

  const rackPanels = racks.data?.map((r) => {
    const inRack = all.filter((s) => s.rack_id === r.id);
    return (
      <section key={r.id} className="stack-tight" aria-label={r.name}>
        <div className="section-h">
          <h2>{r.name}</h2>
          {addSystem(`/systems/new?location_id=${locationId}&rack_id=${r.id}`)}
        </div>
        {inRack.length ? <SystemRows systems={inRack} /> : <EmptyBox text={strings.places.emptyRack} />}
      </section>
    );
  });
  const freeStanding = (
    <section className="stack-tight" aria-label={strings.places.freeStanding}>
      <div className="section-h">
        <h2>{strings.places.freeStanding}</h2>
        {addSystem(`/systems/new?location_id=${locationId}`)}
      </div>
      {loose.length ? <SystemRows systems={loose} /> : <EmptyBox text={strings.places.noSystems} />}
    </section>
  );
  const vesselsPanel = ves.length > 0 && (
    <section className="stack-tight" aria-label={strings.places.vessels}>
      <div className="section-h">
        <h2>{strings.places.vessels}</h2>
      </div>
      <Card>
        {ves.map((v) => (
          <Row key={v.id} to={`/vessels/${v.id}`} title={v.name} sub={strings.propagation.kinds[v.kind]} chevron />
        ))}
      </Card>
    </section>
  );
  const moneyCard = <MoneyCard variant="place" scope={{ type: "room", id: locationId }} />;
  const equipmentCard = <EquipmentCard variant="room" locationId={locationId} roomName={room.data.name} />;

  return (
    <section className="page stack">
      <TopBar backTo="/places" backLabel={strings.pages.places} title={room.data.name} />
      <header className="page-head">
        <div className="page-head-main">
          <h1>{room.data.name}</h1>
          {systems.data && vessels.data && (
            <p className="muted">{strings.places.roomMeta(all.length, ves.length, 0)}</p>
          )}
        </div>
        <button type="button" className="button-outline" onClick={() => setAddingRack(true)}>
          <Icon name="plus" size={18} />
          {strings.places.addRack}
        </button>
      </header>

      {wide ? (
        <div className="room-cols">
          <div className="stack">
            {rackPanels}
            {freeStanding}
            {vesselsPanel}
          </div>
          <div className="stack">
            {moneyCard}
            {equipmentCard}
          </div>
        </div>
      ) : (
        <>
          {rackPanels}
          {freeStanding}
          {moneyCard}
          {equipmentCard}
          {vesselsPanel}
        </>
      )}

      {addingRack && (
        <SaveForm
          initial={{ name: "" }}
          canSubmit={(v) => v.name.trim() !== ""}
          onSave={(v) => createRack.mutateAsync({ location_id: locationId, name: v.name.trim() })}
          onSaved={() => setAddingRack(false)}
          renderLayout={(body, footer) => (
            <Sheet
              open
              title={strings.places.addRack}
              sub={room.data.name}
              onClose={() => setAddingRack(false)}
              footer={footer}
            >
              {body}
            </Sheet>
          )}
          render={(v, set) => (
            <TextField label={strings.places.rackName} required value={v.name} onChange={(name) => set({ name })} />
          )}
        />
      )}

      {racks.data && systems.data && vessels.data && equipment.data && (
        <div className="room-foot">
          <DeleteRoom
            id={locationId}
            name={room.data.name}
            empty={!racks.data.length && !systems.data.length && !vessels.data.length && !equipment.data.length}
          />
        </div>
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
