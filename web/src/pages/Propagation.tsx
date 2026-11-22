import { type BatchView, VESSEL_KINDS, VESSEL_MEDIA, type VesselKind, type VesselMedium, type VesselView } from "@hydrocore/shared";
import { useState } from "react";
import { Link } from "react-router";
import { useBatches, useCreateBatch, useCreateVessel } from "../api/propagationQueries";
import { useLocations, usePlants, useSpeciesIcons, useSpeciesList, useVessels } from "../api/queries";
import { NumberField, num, SelectField, TextField } from "../components/fields";
import { Badge, Card, GroupHeader, PageTitle, Row } from "../components/kit";
import { PlantIcon } from "../components/PlantIcon";
import { errorText } from "../components/SaveForm";
import { Sheet } from "../components/Sheet";
import { useToast } from "../components/Toast";
import { strings } from "../strings";
import { useSingleFlight } from "../api/singleFlight";

const daysSince = (date: string) => Math.max(0, Math.floor((Date.now() - new Date(date).getTime()) / 86_400_000));

export function BatchRow({ b, common }: { b: BatchView; common: string }) {
  const iconOf = useSpeciesIcons();
  const alive = b.counts.at(-1)?.alive ?? 0;
  return (
    <Row
      to={`/batches/${b.id}`}
      lead={<PlantIcon icon={iconOf(b.species_id)} label={common} />}
      title={[common, b.cultivar].filter(Boolean).join(" · ")}
      sub={strings.propagation.batchRow(alive, b.sown_count, daysSince(b.sown_at))}
      side={b.germination_rate !== null ? <Badge tone="ok">{strings.propagation.percent(b.germination_rate)}</Badge> : null}
    />
  );
}

/** Vessels grouped by room, each with its batches and plants (UI design §6.6). */
export function Propagation() {
  const [archived, setArchived] = useState(false);
  const vessels = useVessels(archived ? { include_archived: "true" } : {});
  const locations = useLocations();
  const batches = useBatches({ status: "active" });
  const plants = usePlants();
  const species = useSpeciesList();
  const iconOf = useSpeciesIcons();
  const [sheet, setSheet] = useState<"vessel" | "batch" | null>(null);
  const common = (id: string) => species.data?.find((s) => s.id === id)?.names.common ?? id;

  return (
    <section className="page stack">
      <PageTitle title={strings.pages.propagation} />
      <div className="header-actions">
        <button type="button" className="button-main" onClick={() => setSheet("batch")} disabled={!vessels.data?.length}>
          {strings.propagation.newBatch}
        </button>
        <button type="button" className="button-soft" onClick={() => setSheet("vessel")}>
          {strings.propagation.addVessel}
        </button>
      </div>
      {vessels.error && <p className="form-error">{errorText(vessels.error)}</p>}
      {vessels.data?.length === 0 && <p className="muted">{strings.propagation.none}</p>}
      {locations.data?.map((l) => {
        const here = vessels.data?.filter((v) => v.location_id === l.id) ?? [];
        if (!here.length) return null;
        return here.map((v) => (
          <div key={v.id}>
            <GroupHeader title={<Link to={`/vessels/${v.id}`}>{v.name}</Link>} sub={`${strings.propagation.kinds[v.kind]} · ${l.name}`} count={v.plant_count + v.active_batches} />
            <Card>
              {batches.data
                ?.filter((b) => b.vessel_id === v.id)
                .map((b) => (
                  <BatchRow key={b.id} b={b} common={common(b.species_id)} />
                ))}
              {plants.data
                ?.filter((p) => p.placement?.type === "vessel" && p.placement.vessel_id === v.id)
                .map((p) => (
                  <Row key={p.id} to={`/plants/${p.id}`} lead={<PlantIcon icon={iconOf(p.species.id)} photoUrl={p.photo_thumb} label={p.name} />} title={p.name} sub={strings.stages[p.stage.stage] ?? p.stage.stage} />
                ))}
              {v.status === "archived" && <Row title={strings.propagation.archived} />}
              {v.plant_count + v.active_batches === 0 && v.status === "active" && <Row to={`/vessels/${v.id}`} title={strings.propagation.newBatch} />}
            </Card>
          </div>
        ));
      })}
      <button type="button" className="link-button" onClick={() => setArchived((a) => !a)}>
        {archived ? strings.propagation.hideArchived : strings.propagation.showArchived}
      </button>
      <Sheet open={sheet === "vessel"} title={strings.propagation.addVessel} onClose={() => setSheet(null)}>
        {sheet === "vessel" && <VesselForm onDone={() => setSheet(null)} />}
      </Sheet>
      <Sheet open={sheet === "batch"} title={strings.propagation.newBatch} onClose={() => setSheet(null)}>
        {sheet === "batch" && vessels.data && <BatchForm vessels={vessels.data.filter((v) => v.status === "active")} onDone={() => setSheet(null)} />}
      </Sheet>
    </section>
  );
}

function VesselForm({ onDone }: { onDone: () => void }) {
  const create = useSingleFlight(useCreateVessel());
  const locations = useLocations();
  const toast = useToast();
  const [name, setName] = useState("");
  const [kind, setKind] = useState<VesselKind>("cube_tray");
  const [medium, setMedium] = useState<VesselMedium>("rockwool");
  const [room, setRoom] = useState("");
  const locationId = room || locations.data?.[0]?.id || "";
  return (
    <>
      <TextField label={strings.propagation.vesselName} value={name} onChange={setName} />
      <SelectField label={strings.propagation.room} value={locationId} onChange={setRoom}>
        {locations.data?.map((l) => (
          <option key={l.id} value={l.id}>
            {l.name}
          </option>
        ))}
      </SelectField>
      <SelectField label={strings.propagation.vesselKind} value={kind} onChange={(v) => setKind(v as VesselKind)}>
        {VESSEL_KINDS.map((k) => (
          <option key={k} value={k}>
            {strings.propagation.kinds[k]}
          </option>
        ))}
      </SelectField>
      <SelectField label={strings.propagation.vesselMedium} value={medium} onChange={(v) => setMedium(v as VesselMedium)}>
        {VESSEL_MEDIA.map((m) => (
          <option key={m} value={m}>
            {strings.propagation.media[m]}
          </option>
        ))}
      </SelectField>
      {create.error && (
        <p className="form-error" role="alert">
          {errorText(create.error)}
        </p>
      )}
      <button
        type="button"
        className="button-main"
        disabled={!name.trim() || !locationId || create.isPending}
        onClick={() => create.mutate({ name: name.trim(), kind, medium, location_id: locationId }, { onSuccess: () => (onDone(), toast.show(strings.propagation.saveVessel)) })}
      >
        {strings.propagation.saveVessel}
      </button>
    </>
  );
}

export function BatchForm({ vessels, vesselId, onDone }: { vessels: VesselView[]; vesselId?: string; onDone: () => void }) {
  const create = useSingleFlight(useCreateBatch());
  const species = useSpeciesList();
  const toast = useToast();
  const [vessel, setVessel] = useState(vesselId ?? vessels[0]?.id ?? "");
  const [sp, setSp] = useState("");
  const [cultivar, setCultivar] = useState("");
  const [count, setCount] = useState("10");
  const [sownAt, setSownAt] = useState(new Date().toLocaleDateString("sv"));
  const speciesId = sp || species.data?.[0]?.id || "";
  const n = num(count);
  return (
    <>
      {!vesselId && (
        <SelectField label={strings.propagation.vessel} value={vessel} onChange={setVessel}>
          {vessels.map((v) => (
            <option key={v.id} value={v.id}>
              {v.name}
            </option>
          ))}
        </SelectField>
      )}
      <SelectField label={strings.batch.species} value={speciesId} onChange={setSp}>
        {species.data?.map((s) => (
          <option key={s.id} value={s.id}>
            {s.names.common}
          </option>
        ))}
      </SelectField>
      <TextField label={strings.batch.cultivar} value={cultivar} onChange={setCultivar} />
      <NumberField label={strings.batch.sownCount} value={count} onChange={setCount} />
      <TextField label={strings.batch.sownAt} type="date" value={sownAt} onChange={setSownAt} />
      {create.error && (
        <p className="form-error" role="alert">
          {errorText(create.error)}
        </p>
      )}
      <button
        type="button"
        className="button-main"
        disabled={!vessel || !speciesId || !n || n < 1 || create.isPending}
        onClick={() =>
          create.mutate(
            { vessel_id: vessel, species_id: speciesId, sown_count: n!, sown_at: sownAt, ...(cultivar.trim() ? { cultivar: cultivar.trim() } : {}) },
            { onSuccess: () => (onDone(), toast.show(strings.batch.save)) },
          )
        }
      >
        {strings.batch.save}
      </button>
    </>
  );
}
