import type { AreaView, SystemView } from "@rhizel/shared";
import { useState } from "react";
import { useNavigate, useParams } from "react-router";
import { useAreas, useMoveToArea } from "../api/areaQueries";
import { useEquipment } from "../api/gearQueries";
import { useCreateRack, useDeleteLocation, useLocation, useRacks, useSystems, useVessels } from "../api/queries";
import { useSingleFlight } from "../api/singleFlight";
import { useHashScroll } from "../areas";
import { ActionMenu } from "../components/ActionMenu";
import { AreaSheet } from "../components/areas/AreaSheet";
import { RoomCameras } from "../components/cameras/ThingCameras";
import { MoneyCard } from "../components/costs/MoneyCard";
import { TextField } from "../components/fields";
import { EquipmentCard } from "../components/gear/EquipmentCard";
import { EquipmentSheet } from "../components/gear/EquipmentSheet";
import { GearRow } from "../components/gear/GearRow";
import { GuidesRow } from "../components/guides/GuidesRow";
import { Icon } from "../components/icons";
import { Card, EmptyBox, Row, TopBar } from "../components/kit";
import { errorText, loadErrorText, SaveForm } from "../components/SaveForm";
import { Sheet } from "../components/Sheet";
import { Skeleton } from "../components/Skeleton";
import { useToast } from "../components/Toast";
import { VesselSheet } from "../components/VesselSheet";
import { strings } from "../strings";
import { useWide } from "../useWide";
import { AreaGroups, type Selection } from "./room/AreaGroups";
import { EditRoomSheet } from "./room/EditRoomSheet";
import { groupRoom } from "./room/groups";
import { MoveSheet } from "./room/MoveSheet";
import { RacksSection } from "./room/RacksCard";
import { RoomFolds } from "./room/RoomFolds";
import { SelectBar } from "./room/SelectBar";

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
          badges={<GearRow thing={s} scope="card" />}
          chevron
        />
      ))}
    </Card>
  );
}

type RoomSheet = "menu" | "actions" | "edit" | "area" | "vessel" | "rack" | "equipment";

export function Room() {
  const { locationId = "" } = useParams();
  const room = useLocation(locationId);
  const racks = useRacks(locationId);
  const systems = useSystems({ location_id: locationId });
  const createRack = useCreateRack();
  const vessels = useVessels({ location_id: locationId });
  const [sheet, setSheet] = useState<RoomSheet | null>(null);
  const [editingArea, setEditingArea] = useState<AreaView | null>(null);
  // Select mode: null while not picking, else the ticked things ("system:<id>" / "vessel:<id>").
  const [picked, setPicked] = useState<ReadonlySet<string> | null>(null);
  const [moving, setMoving] = useState(false);
  const move = useMoveToArea();
  const toast = useToast();
  const areas = useAreas(locationId);
  const wide = useWide();
  // Same query as the card, so it is fetched once; retired equipment also keeps the room from being deleted.
  const equipment = useEquipment({ location_id: locationId, include_retired: true });

  const areaList = areas.data ?? [];
  const hasAreas = areaList.length > 0;
  useHashScroll(Boolean(room.data && hasAreas && systems.data && vessels.data));

  if (!room.data)
    return room.error ? <p className="page muted">{loadErrorText(room.error)}</p> : <Skeleton kind="page" />;
  const all = systems.data ?? [];
  const loose = all.filter((s) => !s.rack_id);
  const ves = vessels.data ?? [];
  // An areas load error leaves the page as a room without areas (the rest still works).
  const loaded = Boolean(racks.data && systems.data && vessels.data && equipment.data && (areas.data || areas.isError));
  const empty =
    loaded && !racks.data?.length && !all.length && !ves.length && !equipment.data?.length && !areas.data?.length;
  const openMenu = () => setSheet("menu");
  const selecting = picked !== null;
  const selection: Selection | undefined = picked
    ? {
        selected: picked,
        toggle: (key) =>
          setPicked((prev) => {
            const next = new Set(prev);
            if (!next.delete(key)) next.add(key);
            return next;
          }),
        add: (keys) => setPicked((prev) => new Set([...(prev ?? []), ...keys])),
      }
    : undefined;
  const leaveSelect = () => {
    setPicked(null);
    setMoving(false);
  };
  const moveTo = (areaId: string | null) => {
    if (!picked) return;
    // Systems first, then vessels, as the lists show them.
    const items = [...picked]
      .map((k) => {
        const [type, id] = k.split(":") as ["system" | "vessel", string];
        return { type, id };
      })
      .sort((a, b) => (a.type === b.type ? 0 : a.type === "system" ? -1 : 1));
    move.mutate(
      { area_id: areaId, items },
      {
        onSuccess: (r) => {
          leaveSelect();
          toast.show(strings.areas.moved(r.count, r.area?.name ?? null));
        },
      },
    );
  };

  const rackPanels = racks.data?.map((r) => {
    const inRack = all.filter((s) => s.rack_id === r.id);
    return (
      <section key={r.id} className="stack-tight" aria-label={r.name}>
        <div className="section-h">
          <h2>{r.name}</h2>
        </div>
        {inRack.length ? <SystemRows systems={inRack} /> : <EmptyBox text={strings.places.emptyRack} />}
      </section>
    );
  });
  const freeStanding = (
    <section className="stack-tight" aria-label={strings.places.freeStanding}>
      <div className="section-h">
        <h2>{strings.places.freeStanding}</h2>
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
          <Row
            key={v.id}
            to={`/vessels/${v.id}`}
            title={v.name}
            sub={strings.propagation.kinds[v.kind]}
            badges={<GearRow thing={v} scope="card" />}
            chevron
          />
        ))}
      </Card>
    </section>
  );
  const moneyCard = <MoneyCard variant="place" scope={{ type: "room", id: locationId }} />;
  const equipmentCard = <EquipmentCard locationId={locationId} roomName={room.data.name} />;
  const cameras = <RoomCameras locationId={locationId} />;
  const areaGroups = (
    <AreaGroups
      groups={groupRoom(areaList, all, ves)}
      racks={racks.data ?? []}
      onEditArea={(a) => setEditingArea(a)}
      selection={selection}
    />
  );

  const guides = <GuidesRow type="location" id={locationId} name={room.data.name} />;
  return (
    <section className={selecting ? "page stack room-selecting" : "page stack"}>
      <TopBar backTo="/places" backLabel={strings.pages.places} title={room.data.name} />
      <header className="page-head">
        <div className="page-head-main">
          <h1>{room.data.name}</h1>
          {empty ? (
            <p className="muted">{strings.roomPage.emptyTitle}</p>
          ) : selecting ? (
            <p className="muted">{strings.areas.pickHint}</p>
          ) : (
            systems.data &&
            vessels.data && (
              <p className="muted">
                {strings.places.roomMeta(
                  all.length,
                  ves.length,
                  0,
                  areaList.length,
                  all.filter((s) => s.type === "soil_pot").length,
                )}
              </p>
            )
          )}
        </div>
        {!selecting && (
          <div className="page-head-actions">
            <button
              type="button"
              className="square-button"
              aria-label={strings.roomPage.actions}
              onClick={() => setSheet("actions")}
            >
              <Icon name="more" size={20} />
            </button>
            {!empty && (
              <button type="button" className="button-primary" onClick={openMenu}>
                <Icon name="plus" size={18} />
                {strings.roomPage.add}
              </button>
            )}
          </div>
        )}
      </header>

      {empty ? (
        <div className="empty room-empty">
          <b>{strings.roomPage.emptyTitle}</b>
          <p>{strings.roomPage.emptyBody}</p>
          <button type="button" className="button-main" onClick={openMenu}>
            <Icon name="plus" size={18} />
            {strings.roomPage.emptyAdd}
          </button>
        </div>
      ) : hasAreas ? (
        wide ? (
          <div className="room-cols">
            <div className="stack">
              {areaGroups}
              {guides}
            </div>
            <div className="stack">
              {cameras}
              {equipmentCard}
              {moneyCard}
              <RacksSection racks={racks.data ?? []} systems={all} />
            </div>
          </div>
        ) : (
          <>
            {cameras}
            {areaGroups}
            {!selecting && (
              <RoomFolds locationId={locationId} roomName={room.data.name} racks={racks.data ?? []} systems={all} />
            )}
            {guides}
          </>
        )
      ) : wide ? (
        <div className="room-cols">
          <div className="stack">
            {rackPanels}
            {freeStanding}
            {vesselsPanel}
            {guides}
          </div>
          <div className="stack">
            {cameras}
            {moneyCard}
            {equipmentCard}
          </div>
        </div>
      ) : (
        <>
          {cameras}
          {rackPanels}
          {freeStanding}
          {moneyCard}
          {equipmentCard}
          {vesselsPanel}
          {guides}
        </>
      )}
      {areas.isError && (
        <p className="form-error" role="alert">
          {loadErrorText(areas.error)}
        </p>
      )}

      <ActionMenu
        open={sheet === "actions"}
        title={strings.roomPage.actions}
        sub={room.data.name}
        onClose={() => setSheet(null)}
        items={[
          ...(hasAreas
            ? [{ key: "move", label: strings.roomPage.moveThings, onSelect: () => setPicked(new Set()) }]
            : []),
          { key: "edit", label: strings.roomPage.editRoom, onSelect: () => setSheet("edit") },
        ]}
      />
      <EditRoomSheet
        open={sheet === "edit"}
        onClose={() => setSheet(null)}
        locationId={locationId}
        name={room.data.name}
        aliases={room.data.aliases}
      />
      <ActionMenu
        open={sheet === "menu"}
        title={strings.roomPage.addTitle}
        sub={room.data.name}
        onClose={() => setSheet(null)}
        items={[
          {
            key: "area",
            label: strings.roomPage.addArea,
            sub: strings.roomPage.addAreaSub,
            onSelect: () => setSheet("area"),
          },
          { key: "system", label: strings.roomPage.addSystem, to: `/systems/new?location_id=${locationId}` },
          { key: "vessel", label: strings.roomPage.addVessel, onSelect: () => setSheet("vessel") },
          { key: "rack", label: strings.roomPage.addRack, onSelect: () => setSheet("rack") },
          { key: "equipment", label: strings.roomPage.addEquipment, onSelect: () => setSheet("equipment") },
        ]}
      />
      <AreaSheet
        open={sheet === "area"}
        onClose={() => setSheet(null)}
        locationId={locationId}
        roomName={room.data.name}
      />
      <AreaSheet
        open={editingArea !== null}
        onClose={() => setEditingArea(null)}
        locationId={locationId}
        roomName={room.data.name}
        area={editingArea ?? undefined}
      />
      {selection && (
        <>
          <SelectBar
            count={picked?.size ?? 0}
            onCancel={leaveSelect}
            onMove={() => {
              move.reset();
              setMoving(true);
            }}
          />
          <MoveSheet
            open={moving}
            onClose={() => setMoving(false)}
            count={picked?.size ?? 0}
            locationId={locationId}
            roomName={room.data.name}
            areas={areaList}
            onMove={moveTo}
            busy={move.isPending}
            error={move.error}
          />
        </>
      )}
      <VesselSheet open={sheet === "vessel"} onClose={() => setSheet(null)} locationId={locationId} />
      <EquipmentSheet
        open={sheet === "equipment"}
        onClose={() => setSheet(null)}
        locationId={locationId}
        roomName={room.data.name}
      />
      {sheet === "rack" && (
        <SaveForm
          initial={{ name: "" }}
          canSubmit={(v) => v.name.trim() !== ""}
          onSave={(v) => createRack.mutateAsync({ location_id: locationId, name: v.name.trim() })}
          onSaved={() => setSheet(null)}
          renderLayout={(body, footer) => (
            <Sheet
              open
              title={strings.places.addRack}
              sub={room.data.name}
              onClose={() => setSheet(null)}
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
