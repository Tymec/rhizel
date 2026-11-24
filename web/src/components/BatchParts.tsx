import type { BatchView, VesselView } from "@rhizel/shared";
import { useState } from "react";
import { useCreateBatch } from "../api/propagationQueries";
import { useSpeciesIcons, useSpeciesList } from "../api/queries";
import { useSingleFlight } from "../api/singleFlight";
import { strings } from "../strings";
import { useDaysSince, useToday } from "./care/careWords";
import { DateField } from "./DateField";
import { NumberField, num, SelectField, TextField } from "./fields";
import { Badge, Row } from "./kit";
import { PlantIcon } from "./PlantIcon";
import { errorText } from "./SaveForm";
import { useToast } from "./Toast";

export function BatchRow({ b, common }: { b: BatchView; common: string }) {
  const daysSince = useDaysSince();
  const iconOf = useSpeciesIcons();
  const alive = b.counts.at(-1)?.alive ?? 0;
  return (
    <Row
      to={`/batches/${b.id}`}
      lead={<PlantIcon icon={iconOf(b.species_id)} label={common} />}
      title={[common, b.cultivar].filter(Boolean).join(" · ")}
      sub={strings.propagation.batchRow(alive, b.sown_count, daysSince(b.sown_at))}
      side={
        b.germination_rate !== null ? <Badge tone="ok">{strings.propagation.percent(b.germination_rate)}</Badge> : null
      }
    />
  );
}

export function BatchForm({
  vessels,
  vesselId,
  onDone,
}: {
  vessels: VesselView[];
  vesselId?: string;
  onDone: () => void;
}) {
  const create = useSingleFlight(useCreateBatch());
  const species = useSpeciesList();
  const toast = useToast();
  const [vessel, setVessel] = useState(vesselId ?? vessels[0]?.id ?? "");
  const [sp, setSp] = useState("");
  const [cultivar, setCultivar] = useState("");
  const [count, setCount] = useState("10");
  const today = useToday();
  // null until picked, so it follows Settings' today when Settings finishes loading.
  const [sownAt, setSownAt] = useState<string | null>(null);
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
      <DateField label={strings.batch.sownAt} value={sownAt ?? today} today={today} onChange={setSownAt} />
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
            {
              vessel_id: vessel,
              species_id: speciesId,
              sown_count: n!,
              sown_at: sownAt ?? today,
              ...(cultivar.trim() ? { cultivar: cultivar.trim() } : {}),
            },
            {
              onSuccess: () => {
                onDone();
                toast.show(strings.batch.save);
              },
            },
          )
        }
      >
        {strings.batch.save}
      </button>
    </>
  );
}
