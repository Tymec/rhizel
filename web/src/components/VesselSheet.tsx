import { VESSEL_KINDS, VESSEL_MEDIA, type VesselKind, type VesselMedium } from "@rhizel/shared";
import { useState } from "react";
import { useCreateVessel } from "../api/propagationQueries";
import { useLocations } from "../api/queries";
import { useSingleFlight } from "../api/singleFlight";
import { strings } from "../strings";
import { AreaSelect } from "./areas/AreaSelect";
import { SelectField, TextField } from "./fields";
import { errorText } from "./SaveForm";
import { Sheet } from "./Sheet";
import { useToast } from "./Toast";

/** Add a propagation vessel. `locationId` presets the room (still changeable). */
export function VesselSheet({
  open,
  onClose,
  locationId,
}: {
  open: boolean;
  onClose: () => void;
  locationId?: string;
}) {
  if (!open) return null;
  return <VesselForm onDone={onClose} locationId={locationId} />;
}

function VesselForm({ onDone, locationId: preset }: { onDone: () => void; locationId?: string }) {
  const create = useSingleFlight(useCreateVessel());
  const locations = useLocations();
  const toast = useToast();
  const [name, setName] = useState("");
  const [kind, setKind] = useState<VesselKind>("cube_tray");
  const [medium, setMedium] = useState<VesselMedium>("rockwool");
  const [room, setRoom] = useState(preset ?? "");
  const [area, setArea] = useState("");
  const locationId = room || locations.data?.[0]?.id || "";
  const footer = (
    <button
      type="button"
      className="button-main"
      disabled={!name.trim() || !locationId || create.isPending}
      onClick={() =>
        create.mutate(
          { name: name.trim(), kind, medium, location_id: locationId, ...(area ? { area_id: area } : {}) },
          {
            onSuccess: () => {
              onDone();
              toast.show(strings.propagation.saveVessel);
            },
          },
        )
      }
    >
      {strings.propagation.saveVessel}
    </button>
  );
  return (
    <Sheet open title={strings.propagation.addVesselTitle} onClose={onDone} footer={footer}>
      <TextField label={strings.propagation.vesselName} required value={name} onChange={setName} />
      <div className="area-row">
        <SelectField
          label={strings.propagation.room}
          required
          value={locationId}
          onChange={(v) => {
            setRoom(v);
            setArea("");
          }}
        >
          {locations.data?.map((l) => (
            <option key={l.id} value={l.id}>
              {l.name}
            </option>
          ))}
        </SelectField>
        <AreaSelect
          locationId={locationId}
          roomName={locations.data?.find((l) => l.id === locationId)?.name ?? ""}
          value={area}
          onChange={setArea}
        />
      </div>
      <div className="form-grid-2">
        <SelectField label={strings.propagation.vesselKind} value={kind} onChange={(v) => setKind(v as VesselKind)}>
          {VESSEL_KINDS.map((k) => (
            <option key={k} value={k}>
              {strings.propagation.kinds[k]}
            </option>
          ))}
        </SelectField>
        <SelectField
          label={strings.propagation.vesselMedium}
          value={medium}
          onChange={(v) => setMedium(v as VesselMedium)}
        >
          {VESSEL_MEDIA.map((m) => (
            <option key={m} value={m}>
              {strings.propagation.media[m]}
            </option>
          ))}
        </SelectField>
      </div>
      {create.error && (
        <p className="form-error" role="alert">
          {errorText(create.error)}
        </p>
      )}
    </Sheet>
  );
}
