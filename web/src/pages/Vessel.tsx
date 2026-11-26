import { useState } from "react";
import { useParams } from "react-router";
import { useBatches, usePatchVessel, useVessel } from "../api/propagationQueries";
import { useLocations, usePlants, useSpeciesIcons, useSpeciesList } from "../api/queries";
import { useSingleFlight } from "../api/singleFlight";
import { BatchForm, BatchRow } from "../components/BatchParts";
import { CareTiles } from "../components/care/CareTiles";
import { RemindersList } from "../components/care/RemindersList";
import { ScopeHistory } from "../components/care/ScopeHistory";
import { MoneyCard } from "../components/costs/MoneyCard";
import { SelectField, TextField } from "../components/fields";
import { EquipmentCard } from "../components/gear/EquipmentCard";
import { Card, GroupHeader, PageTitle, Row, TopBar } from "../components/kit";
import { PhotoInput } from "../components/PhotoInput";
import { PlantIcon } from "../components/PlantIcon";
import { errorText, SaveForm } from "../components/SaveForm";
import { Sheet } from "../components/Sheet";
import { Skeleton } from "../components/Skeleton";
import { useToast } from "../components/Toast";
import { strings } from "../strings";
import { ModifierBadges } from "./plant/modifiers";

export function Vessel() {
  const { id = "" } = useParams();
  const vessel = useVessel(id);
  const batches = useBatches({ vessel_id: id });
  const plants = usePlants({ vessel_id: id });
  const species = useSpeciesList();
  const iconOf = useSpeciesIcons();
  // The room's name is the equipment sheet's sub line.
  const rooms = useLocations();
  const patch = useSingleFlight(usePatchVessel(id));
  const toast = useToast();
  const [sheet, setSheet] = useState<"batch" | "photo" | "edit" | null>(null);
  if (!vessel.data)
    return vessel.error ? <p className="page muted">{errorText(vessel.error)}</p> : <Skeleton kind="page" />;
  const v = vessel.data;
  const common = (sid: string) => species.data?.find((s) => s.id === sid)?.names.common ?? sid;
  const active = v.status === "active";

  return (
    <section className="page stack">
      <TopBar backTo="/propagation" backLabel={strings.pages.propagation} title={v.name} />
      <PageTitle
        title={v.name}
        aside={`${strings.propagation.kinds[v.kind]} · ${strings.propagation.media[v.medium]}`}
      />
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
      {(plants.data?.length ?? 0) > 0 && (
        <div>
          <GroupHeader title={strings.propagation.plants} count={plants.data!.length} />
          <Card>
            {plants.data!.map((p) => (
              <Row
                key={p.id}
                to={`/plants/${p.id}`}
                lead={<PlantIcon icon={iconOf(p.species.id)} photoUrl={p.photo_thumb} label={p.name} />}
                title={p.name}
                sub={p.tracking === "display" ? p.species.common : (strings.stages[p.stage.stage] ?? p.stage.stage)}
                side={<ModifierBadges p={p} />}
              />
            ))}
          </Card>
        </div>
      )}
      {(batches.data?.length ?? 0) > 0 && (
        <div>
          <GroupHeader title={strings.propagation.batches} count={batches.data!.length} />
          <Card>
            {batches.data!.map((b) => (
              <BatchRow key={b.id} b={b} common={common(b.species_id)} />
            ))}
          </Card>
        </div>
      )}
      <MoneyCard variant="place" scope={{ type: "vessel", id: v.id }} />
      <EquipmentCard
        variant="scope"
        scope={{ type: "vessel", id: v.id }}
        locationId={v.location_id}
        roomName={rooms.data?.find((r) => r.id === v.location_id)?.name}
        retired={!active}
      />
      {patch.error && (
        <p className="form-error" role="alert">
          {errorText(patch.error)}
        </p>
      )}
      {active && <RemindersList scope={{ type: "vessel", id: v.id }} />}
      <ScopeHistory scope={{ type: "vessel", id: v.id, name: v.name }} />
      <button type="button" className="button-soft" onClick={() => setSheet("edit")}>
        {strings.propagation.edit}
      </button>
      {active && (
        <button
          type="button"
          className="button-soft"
          disabled={patch.isPending}
          onClick={() =>
            patch.mutate({ status: "archived" }, { onSuccess: () => toast.show(strings.plant.toasts.archived) })
          }
        >
          {strings.propagation.archive}
        </button>
      )}
      <Sheet open={sheet === "batch"} title={strings.propagation.newBatch} sub={v.name} onClose={() => setSheet(null)}>
        {sheet === "batch" && <BatchForm vessels={[v]} vesselId={v.id} onDone={() => setSheet(null)} />}
      </Sheet>
      <Sheet open={sheet === "edit"} title={strings.propagation.editTitle} sub={v.name} onClose={() => setSheet(null)}>
        {sheet === "edit" && <EditVessel v={v} onDone={() => setSheet(null)} />}
      </Sheet>
      <Sheet open={sheet === "photo"} title={strings.photo.title} sub={v.name} onClose={() => setSheet(null)}>
        <PhotoInput ownerType="vessel" ownerId={v.id} onDone={() => setSheet(null)} />
      </Sheet>
    </section>
  );
}

function EditVessel({ v, onDone }: { v: { id: string; name: string; location_id: string }; onDone: () => void }) {
  const patch = usePatchVessel(v.id);
  const rooms = useLocations();
  return (
    <SaveForm
      initial={{ name: v.name, room: v.location_id }}
      canSubmit={(d) => d.name.trim() !== ""}
      onSave={(d) => patch.mutateAsync({ name: d.name.trim(), location_id: d.room })}
      onSaved={onDone}
      render={(d, set) => (
        <>
          <TextField label={strings.propagation.vesselName} value={d.name} onChange={(name) => set({ ...d, name })} />
          <SelectField label={strings.propagation.room} value={d.room} onChange={(room) => set({ ...d, room })}>
            {(rooms.data ?? []).map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </SelectField>
        </>
      )}
    />
  );
}
