import { useState } from "react";
import { Link, useParams } from "react-router";
import { useScopeTimeline } from "../api/careQueries";
import { useBatches, usePatchVessel, useVessel } from "../api/propagationQueries";
import { useLocations, usePlants, useSpeciesIcons, useSpeciesList } from "../api/queries";
import { useSingleFlight } from "../api/singleFlight";
import { areaHref, areaPatch } from "../areas";
import { ActionMenu } from "../components/ActionMenu";
import { AreaSelect } from "../components/areas/AreaSelect";
import { BatchRow, BatchSheet } from "../components/BatchParts";
import { ThingCameras } from "../components/cameras/ThingCameras";
import { CareTiles } from "../components/care/CareTiles";
import { RemindersList } from "../components/care/RemindersList";
import { ScopeHistory } from "../components/care/ScopeHistory";
import { MoneyCard } from "../components/costs/MoneyCard";
import { ValueChips } from "../components/external/ValueChips";
import { SelectField, TextField } from "../components/fields";
import { AffectsCard } from "../components/gear/AffectsCard";
import { GearRow, shownGear } from "../components/gear/GearRow";
import { GuidesRow } from "../components/guides/GuidesRow";
import { Icon } from "../components/icons";
import { Card, Row, TopBar } from "../components/kit";
import { useLogLight } from "../components/light/useLogLight";
import { OtherNames } from "../components/OtherNames";
import { PhotoSheet } from "../components/PhotoInput";
import { PlantIcon } from "../components/PlantIcon";
import { PhotoStrip } from "../components/photos/PhotoStrip";
import { photosOfTimeline } from "../components/photos/PhotoViewerSheet";
import { errorText, loadErrorText, SaveForm } from "../components/SaveForm";
import { Sheet } from "../components/Sheet";
import { Skeleton } from "../components/Skeleton";
import { useToast } from "../components/Toast";
import { aliasesChanged } from "../lib/aliases";
import { strings } from "../strings";
import { useWide } from "../useWide";
import { ModifierBadges } from "./plant/modifiers";

export function Vessel() {
  const { id = "" } = useParams();
  const wide = useWide();
  const vessel = useVessel(id);
  const batches = useBatches({ vessel_id: id });
  const plants = usePlants({ vessel_id: id });
  const species = useSpeciesList();
  const iconOf = useSpeciesIcons();
  const timeline = useScopeTimeline({ type: "vessel", id });
  // The room's name is the equipment sheet's sub line.
  const rooms = useLocations();
  const patch = useSingleFlight(usePatchVessel(id));
  const toast = useToast();
  const [sheet, setSheet] = useState<"batch" | "photo" | "edit" | null>(null);
  const [menu, setMenu] = useState(false);
  const lightLog = useLogLight();
  if (!vessel.data)
    return vessel.error ? <p className="page muted">{loadErrorText(vessel.error)}</p> : <Skeleton kind="page" />;
  const v = vessel.data;
  const common = (sid: string) => species.data?.find((s) => s.id === sid)?.names.common ?? sid;
  const active = v.status === "active";
  const photoStrip = (
    <>
      <ThingCameras type="vessel" id={v.id} />
      <PhotoStrip
        photos={photosOfTimeline(timeline.data)}
        ownerName={v.name}
        gallery={`vessel=${v.id}`}
        add={active ? { ownerType: "vessel", ownerId: v.id, label: strings.photos.addPhoto } : undefined}
        hideWhenEmpty
      />
    </>
  );

  const batchList = batches.data ?? [];
  const plantList = plants.data ?? [];
  const loaded = Boolean(batches.data && plants.data);
  const newBatchLink = !wide && active && (
    <button type="button" className="link-button settings-add" onClick={() => setSheet("batch")}>
      <Icon name="plus" size={16} />
      {strings.propagation.newBatch}
    </button>
  );
  // One card answers "what's in this tray?": its seed batches, then the plants growing there.
  const whatsIn =
    batchList.length + plantList.length > 0 ? (
      <section className="stack-tight" aria-label={strings.propagation.whatsIn}>
        <div className="section-h">
          <h2>{strings.propagation.whatsIn}</h2>
          {newBatchLink}
        </div>
        <Card>
          {batchList.length > 0 && <p className="card-group-label">{strings.propagation.batches}</p>}
          {batchList.map((b) => (
            <BatchRow key={b.id} b={b} common={common(b.species_id)} />
          ))}
          {plantList.length > 0 && <p className="card-group-label">{strings.propagation.plants}</p>}
          {plantList.map((p) => (
            <Row
              key={p.id}
              to={`/plants/${p.id}`}
              lead={<PlantIcon icon={iconOf(p.species.id)} photoUrl={p.photo_thumb} label={p.name} />}
              title={p.name}
              sub={p.tracking === "display" ? p.species.common : (strings.stages[p.stage.stage] ?? p.stage.stage)}
              side={<ModifierBadges p={p} />}
              chevron
            />
          ))}
        </Card>
      </section>
    ) : (
      loaded &&
      active && (
        <div className="empty room-empty">
          <b>{strings.propagation.emptyTitle}</b>
          <p>{strings.propagation.emptyBody}</p>
          <button type="button" className="button-main" onClick={() => setSheet("batch")}>
            <Icon name="plus" size={18} />
            {strings.propagation.newBatch}
          </button>
        </div>
      )
    );

  const archive = () =>
    patch.mutate({ status: "archived" }, { onSuccess: () => toast.show(strings.plant.toasts.archived) });
  const archiveBtn = active && (
    <button type="button" className="button-outline" disabled={patch.isPending} onClick={archive}>
      {strings.propagation.archive}
    </button>
  );
  const here = { type: "vessel" as const, id: v.id };
  const affectsCard = (
    <AffectsCard
      type="vessel"
      id={v.id}
      name={v.name}
      locationId={v.location_id}
      roomName={rooms.data?.find((r) => r.id === v.location_id)?.name}
      canAdd={active}
    />
  );
  const room = rooms.data?.find((r) => r.id === v.location_id);
  const moneyCard = <MoneyCard variant="place" scope={here} room={room && { id: room.id, name: room.name }} />;
  const care = active && (
    <div className="stack-tight">
      <div className="section-h">
        <h2>{strings.care.title}</h2>
      </div>
      <CareTiles scope={here} />
    </div>
  );
  const logLight = () =>
    lightLog.log({
      thing: { type: "vessel", id: v.id, name: v.name },
      area: v.area_id && v.area_name ? { id: v.area_id, name: v.area_name } : null,
    });
  const menuItems = [
    { key: "edit", label: strings.propagation.edit, onSelect: () => setSheet("edit") },
    ...(active
      ? [
          { key: "photo", label: strings.propagation.addPhoto, onSelect: () => setSheet("photo") },
          { key: "light", label: strings.light.log, onSelect: logLight },
          { key: "archive", label: strings.propagation.archive, onSelect: archive },
        ]
      : []),
  ];

  const guides = <GuidesRow type="vessel" id={v.id} name={v.name} />;
  return (
    <section className="page stack">
      <TopBar
        backTo="/propagation"
        backLabel={strings.pages.propagation}
        title={v.name}
        menu={
          !wide && (
            <button
              type="button"
              className="icon-button"
              aria-label={strings.propagation.actions}
              onClick={() => setMenu(true)}
            >
              <Icon name="more" />
            </button>
          )
        }
      />
      <header className="page-head">
        <div className="page-head-main">
          <h1>{v.name}</h1>
          <p className="muted">
            {strings.propagation.kinds[v.kind]} · {strings.propagation.media[v.medium]}
            {v.area_id && v.area_name && (
              <>
                {" · "}
                <Link to={areaHref(v.location_id, v.area_id)} className="area-link">
                  {v.area_name}
                </Link>
              </>
            )}
          </p>
          {shownGear(v, "page").length > 0 && (
            <p className="page-head-badges">
              <GearRow thing={v} scope="page" opens />
            </p>
          )}
          <p className="page-head-badges">
            <ValueChips type="vessel" id={v.id} name={v.name} />
          </p>
        </div>
        {wide && (
          <div className="page-head-actions">
            {active && (
              <button type="button" className="button-outline" onClick={() => setSheet("photo")}>
                {strings.propagation.addPhoto}
              </button>
            )}
            {active && (
              <button type="button" className="button-outline" onClick={logLight}>
                {strings.light.log}
              </button>
            )}
            <button type="button" className="button-outline" onClick={() => setSheet("edit")}>
              {strings.propagation.edit}
            </button>
            {archiveBtn}
            {active && (
              <button type="button" className="button-primary" onClick={() => setSheet("batch")}>
                <Icon name="plus" size={18} />
                {strings.propagation.newBatch}
              </button>
            )}
          </div>
        )}
      </header>
      {patch.error && (
        <p className="form-error" role="alert">
          {errorText(patch.error)}
        </p>
      )}
      {wide ? (
        <div className="system-cols">
          <div className="stack">
            {whatsIn}
            {care}
            {active && <RemindersList scope={here} />}
            {guides}
          </div>
          <div className="stack">
            {affectsCard}
            {moneyCard}
            <ScopeHistory scope={{ ...here, name: v.name }} />
            {photoStrip}
          </div>
        </div>
      ) : (
        <>
          {active && <CareTiles scope={here} />}
          {whatsIn}
          {affectsCard}
          {moneyCard}
          {active && <RemindersList scope={here} />}
          <ScopeHistory scope={{ ...here, name: v.name }} />
          {photoStrip}
          {guides}
        </>
      )}
      {lightLog.sheet}
      <ActionMenu open={menu} title={v.name} onClose={() => setMenu(false)} items={menuItems} />
      <BatchSheet open={sheet === "batch"} sub={v.name} vessels={[v]} vesselId={v.id} onClose={() => setSheet(null)} />
      {sheet === "edit" && <EditVessel v={v} onDone={() => setSheet(null)} />}
      <PhotoSheet
        open={sheet === "photo"}
        sub={v.name}
        ownerType="vessel"
        ownerId={v.id}
        onClose={() => setSheet(null)}
      />
    </section>
  );
}

// Exported for tests.
export function EditVessel({
  v,
  onDone,
}: {
  v: { id: string; name: string; location_id: string; area_id: string | null; aliases: string[] };
  onDone: () => void;
}) {
  const patch = usePatchVessel(v.id);
  const rooms = useLocations();
  return (
    <SaveForm
      initial={{ name: v.name, room: v.location_id, area: v.area_id ?? "", aliases: v.aliases }}
      canSubmit={(d) => d.name.trim() !== ""}
      onSave={(d) =>
        patch.mutateAsync({
          name: d.name.trim(),
          location_id: d.room,
          ...areaPatch(v, { location_id: d.room, area_id: d.area }),
          ...(aliasesChanged(v.aliases, d.aliases) ? { aliases: d.aliases } : {}),
        })
      }
      onSaved={onDone}
      renderLayout={(body, footer) => (
        <Sheet open title={strings.propagation.editTitle} sub={v.name} onClose={onDone} footer={footer}>
          {body}
        </Sheet>
      )}
      render={(d, set) => (
        <>
          <TextField
            label={strings.propagation.vesselName}
            required
            value={d.name}
            onChange={(name) => set({ ...d, name })}
          />
          <div className="area-row">
            <SelectField
              label={strings.propagation.room}
              required
              value={d.room}
              // A room change leaves the old room's area behind.
              onChange={(room) => set({ ...d, room, area: "" })}
            >
              {(rooms.data ?? []).map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </SelectField>
            <AreaSelect
              locationId={d.room}
              roomName={rooms.data?.find((r) => r.id === d.room)?.name ?? ""}
              value={d.area}
              onChange={(area) => set({ ...d, area })}
            />
          </div>
          <OtherNames value={d.aliases} onChange={(aliases) => set({ ...d, aliases })} ownName={d.name} />
        </>
      )}
    />
  );
}
