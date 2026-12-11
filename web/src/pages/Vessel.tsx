import { useState } from "react";
import { useParams } from "react-router";
import { useScopeMoney } from "../api/costQueries";
import { useBatches, usePatchVessel, useVessel } from "../api/propagationQueries";
import { useLocations, usePlants, useSpeciesIcons, useSpeciesList } from "../api/queries";
import { useSingleFlight } from "../api/singleFlight";
import { areaPatch } from "../areas";
import { AreaSelect } from "../components/areas/AreaSelect";
import { BatchRow, BatchSheet } from "../components/BatchParts";
import { CareTiles } from "../components/care/CareTiles";
import { RemindersList } from "../components/care/RemindersList";
import { ScopeHistory } from "../components/care/ScopeHistory";
import { MoneyCard } from "../components/costs/MoneyCard";
import { SelectField, TextField } from "../components/fields";
import { EquipmentCard } from "../components/gear/EquipmentCard";
import { Icon } from "../components/icons";
import { Card, Row, TopBar } from "../components/kit";
import { PhotoSheet } from "../components/PhotoInput";
import { PlantIcon } from "../components/PlantIcon";
import { errorText, loadErrorText, SaveForm } from "../components/SaveForm";
import { Sheet } from "../components/Sheet";
import { Skeleton } from "../components/Skeleton";
import { useToast } from "../components/Toast";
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
  const money = useScopeMoney({ type: "vessel", id });
  const hasMoney = Boolean(money.data && (money.data.lifetime_minor > 0 || money.data.gave_back_minor > 0));
  // The room's name is the equipment sheet's sub line.
  const rooms = useLocations();
  const patch = useSingleFlight(usePatchVessel(id));
  const toast = useToast();
  const [sheet, setSheet] = useState<"batch" | "photo" | "edit" | null>(null);
  if (!vessel.data)
    return vessel.error ? <p className="page muted">{loadErrorText(vessel.error)}</p> : <Skeleton kind="page" />;
  const v = vessel.data;
  const common = (sid: string) => species.data?.find((s) => s.id === sid)?.names.common ?? sid;
  const active = v.status === "active";

  const plantsBlock = (plants.data?.length ?? 0) > 0 && (
    <section className="stack-tight" aria-label={strings.propagation.plants}>
      <div className="section-h">
        <h2>{strings.propagation.plants}</h2>
        <span className="muted small tabular">{plants.data!.length}</span>
      </div>
      <Card>
        {plants.data!.map((p) => (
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
  );

  const batchesBlock = (batches.data?.length ?? 0) > 0 && (
    <section className="stack-tight" aria-label={strings.propagation.batches}>
      <div className="section-h">
        <h2>{strings.propagation.batches}</h2>
        <span className="muted small tabular">{batches.data!.length}</span>
      </div>
      <Card>
        {batches.data!.map((b) => (
          <BatchRow key={b.id} b={b} common={common(b.species_id)} />
        ))}
      </Card>
    </section>
  );

  const archiveBtn = active && (
    <button
      type="button"
      className={wide ? "button-outline" : "button-soft"}
      disabled={patch.isPending}
      onClick={() =>
        patch.mutate({ status: "archived" }, { onSuccess: () => toast.show(strings.plant.toasts.archived) })
      }
    >
      {strings.propagation.archive}
    </button>
  );

  return (
    <section className="page stack">
      <TopBar backTo="/propagation" backLabel={strings.pages.propagation} title={v.name} />
      <header className="page-head">
        <div className="page-head-main">
          <h1>{v.name}</h1>
          <p className="muted">
            {strings.propagation.kinds[v.kind]} · {strings.propagation.media[v.medium]}
          </p>
        </div>
        {wide && (
          <div className="page-head-actions">
            {active && (
              <button type="button" className="button-outline" onClick={() => setSheet("photo")}>
                {strings.propagation.addPhoto}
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
        <div className="stack">
          {batchesBlock && hasMoney && (
            <div className="system-cols system-row vessel-top">
              {batchesBlock}
              <MoneyCard variant="place" scope={{ type: "vessel", id: v.id }} />
            </div>
          )}
          <div className="system-cols">
            <div className="stack">
              {(!hasMoney || !batchesBlock) && batchesBlock}
              {plantsBlock}
              {active && (
                <div className="stack-tight">
                  <div className="section-h">
                    <h2>{strings.care.title}</h2>
                  </div>
                  <CareTiles scope={{ type: "vessel", id: v.id }} />
                </div>
              )}
              {active && <RemindersList scope={{ type: "vessel", id: v.id }} />}
            </div>
            <div className="stack">
              {!(batchesBlock && hasMoney) && <MoneyCard variant="place" scope={{ type: "vessel", id: v.id }} />}
              <EquipmentCard
                variant="scope"
                scope={{ type: "vessel", id: v.id }}
                locationId={v.location_id}
                roomName={rooms.data?.find((r) => r.id === v.location_id)?.name}
                retired={!active}
              />
              <ScopeHistory scope={{ type: "vessel", id: v.id, name: v.name }} />
            </div>
          </div>
        </div>
      ) : (
        <>
          {active && <CareTiles scope={{ type: "vessel", id: v.id }} />}
          {active && (
            <div className="header-actions">
              <button type="button" className="button-main" onClick={() => setSheet("batch")}>
                {strings.propagation.newBatch}
              </button>
              <button type="button" className="button-soft" onClick={() => setSheet("photo")}>
                {strings.propagation.addPhoto}
              </button>
            </div>
          )}
          {plantsBlock}
          {batchesBlock}
          <MoneyCard variant="place" scope={{ type: "vessel", id: v.id }} />
          <EquipmentCard
            variant="scope"
            scope={{ type: "vessel", id: v.id }}
            locationId={v.location_id}
            roomName={rooms.data?.find((r) => r.id === v.location_id)?.name}
            retired={!active}
          />
          {active && <RemindersList scope={{ type: "vessel", id: v.id }} />}
          <ScopeHistory scope={{ type: "vessel", id: v.id, name: v.name }} />
          <div className="header-actions">
            <button type="button" className="button-soft" onClick={() => setSheet("edit")}>
              {strings.propagation.edit}
            </button>
            {archiveBtn}
          </div>
        </>
      )}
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

function EditVessel({
  v,
  onDone,
}: {
  v: { id: string; name: string; location_id: string; area_id: string | null };
  onDone: () => void;
}) {
  const patch = usePatchVessel(v.id);
  const rooms = useLocations();
  return (
    <SaveForm
      initial={{ name: v.name, room: v.location_id, area: v.area_id ?? "" }}
      canSubmit={(d) => d.name.trim() !== ""}
      onSave={(d) =>
        patch.mutateAsync({
          name: d.name.trim(),
          location_id: d.room,
          ...areaPatch(v, { location_id: d.room, area_id: d.area }),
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
        </>
      )}
    />
  );
}
