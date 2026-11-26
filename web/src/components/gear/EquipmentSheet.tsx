import {
  EQUIPMENT_KINDS,
  type EquipmentInput,
  type EquipmentKind,
  type EquipmentPatch,
  type EquipmentView,
  type ServeTarget,
} from "@rhizel/shared";
import { useState } from "react";
import {
  useCreateEquipment,
  useDeleteEquipment,
  usePatchEquipment,
  useRestoreEquipment,
  useRetireEquipment,
} from "../../api/gearQueries";
import { usePlants, useRacks, useSystems, useVessels } from "../../api/queries";
import { strings } from "../../strings";
import { useToday } from "../care/careWords";
import { DateField } from "../DateField";
import { SelectField, TextArea, TextField } from "../fields";
import { errorText, SaveForm } from "../SaveForm";
import { Sheet } from "../Sheet";
import { Stepper } from "../Stepper";

const S = strings.gear.equipment;

type Power = "fixed" | "none";
type Values = {
  name: string;
  kind: EquipmentKind;
  power: Power;
  watts: number;
  hours: number;
  /** "type:id" keys, in the order they were ticked. */
  serves: string[];
  rack: string;
  since: string;
  notes: string;
};

// Neutral starting points for the steppers; the grower sets the real numbers.
const START_WATTS = 10;
const START_HOURS = 12;

const key = (type: ServeTarget, id: string) => `${type}:${id}`;
const unkey = (k: string) => {
  const [type, id] = k.split(":") as [ServeTarget, string];
  return { type, id };
};
const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));

const fromEquipment = (today: string, e?: EquipmentView, preServe?: { type: ServeTarget; id: string }): Values => ({
  name: e?.name ?? "",
  kind: e?.kind ?? "light",
  power: e?.power === "none" ? "none" : "fixed",
  watts: e?.watts ?? START_WATTS,
  hours: e?.hours_per_day ?? START_HOURS,
  serves: e ? e.serves.map((s) => key(s.type, s.id)) : preServe ? [key(preServe.type, preServe.id)] : [],
  rack: e?.rack_id ?? "",
  since: e?.in_use_since ?? today,
  notes: e?.notes ?? "",
});

function Chips<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
}) {
  return (
    <div className="field">
      <span className="field-label">{label}</span>
      <div className="gear-chips" role="group" aria-label={label}>
        {options.map((o) => (
          <button
            key={o.value}
            type="button"
            className="chip-button"
            aria-pressed={o.value === value}
            onClick={() => onChange(o.value)}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

/** What this room has that equipment can serve: its systems, its vessels, and the plants sitting in those vessels. */
function useServeOptions(locationId: string, current: EquipmentView | undefined) {
  const systems = useSystems({ location_id: locationId });
  const vessels = useVessels({ location_id: locationId });
  const plants = usePlants({ location_id: locationId });
  const options = [
    ...(systems.data ?? [])
      .filter((s) => s.status !== "retired")
      .map((s) => ({ k: key("system", s.id), name: s.name })),
    ...(vessels.data ?? []).filter((v) => v.status === "active").map((v) => ({ k: key("vessel", v.id), name: v.name })),
    ...(plants.data ?? [])
      .filter((p) => p.status === "alive" && p.placement?.type === "vessel" && p.placement.location_id === locationId)
      .map((p) => ({ k: key("plant", p.id), name: p.name })),
  ];
  // Whatever it serves now stays on the list, so saving never quietly drops it.
  for (const s of current?.serves ?? [])
    if (!options.some((o) => o.k === key(s.type, s.id))) options.push({ k: key(s.type, s.id), name: s.name });
  return options;
}

function EquipmentForm({
  locationId,
  equipment,
  preServe,
  onDone,
}: {
  locationId: string;
  equipment?: EquipmentView;
  preServe?: { type: ServeTarget; id: string };
  onDone: () => void;
}) {
  const create = useCreateEquipment();
  const patch = usePatchEquipment(equipment?.id ?? "");
  const today = useToday();
  const racks = useRacks(locationId);
  const options = useServeOptions(locationId, equipment);
  const initial = fromEquipment(today, equipment, preServe);
  return (
    <SaveForm
      initial={initial}
      submitLabel={S.save}
      canSubmit={(v) => v.name.trim() !== ""}
      onSaved={onDone}
      onSave={(v) => {
        const serves = v.serves.map(unkey);
        if (!equipment) {
          const body: EquipmentInput = {
            location_id: locationId,
            name: v.name.trim(),
            kind: v.kind,
            power: v.power,
            ...(v.power === "fixed" ? { watts: v.watts, hours_per_day: v.hours } : {}),
            serves,
            ...(v.rack ? { rack_id: v.rack } : {}),
            in_use_since: v.since,
            ...(v.notes.trim() ? { notes: v.notes.trim() } : {}),
          };
          return create.mutateAsync(body);
        }
        const body: EquipmentPatch = {
          ...(v.name.trim() !== initial.name ? { name: v.name.trim() } : {}),
          ...(v.kind !== initial.kind ? { kind: v.kind } : {}),
          ...(v.power !== initial.power ? { power: v.power } : {}),
          ...(v.power === "none"
            ? v.power !== initial.power
              ? { watts: null, hours_per_day: null }
              : {}
            : {
                ...(v.watts !== initial.watts || v.power !== initial.power ? { watts: v.watts } : {}),
                ...(v.hours !== initial.hours || v.power !== initial.power ? { hours_per_day: v.hours } : {}),
              }),
          ...(!sameSet(v.serves, initial.serves) ? { serves } : {}),
          ...(v.rack !== initial.rack ? { rack_id: v.rack || null } : {}),
          ...(v.since !== initial.since ? { in_use_since: v.since } : {}),
          ...(v.notes.trim() !== initial.notes.trim() ? { notes: v.notes.trim() } : {}),
        };
        return patch.mutateAsync(body);
      }}
      render={(v, set) => (
        <>
          <TextField label={S.name} value={v.name} onChange={(name) => set({ ...v, name })} />
          <Chips
            label={S.kind}
            value={v.kind}
            options={EQUIPMENT_KINDS.map((k) => ({ value: k, label: strings.gear.kinds[k] }))}
            onChange={(kind) => set({ ...v, kind })}
          />
          {v.power === "fixed" && (
            <div className="gear-two">
              <Stepper
                id="equipment-watts"
                label={S.wattsField}
                value={v.watts}
                onChange={(watts) => set({ ...v, watts })}
                step={1}
                min={1}
                max={100000}
                unit=" W"
                quick={[-10, 10]}
              />
              <Stepper
                id="equipment-hours"
                label={S.hoursField}
                value={v.hours}
                onChange={(hours) => set({ ...v, hours })}
                step={0.5}
                min={0.5}
                max={24}
                unit=" h"
                decimals={1}
              />
            </div>
          )}
          <fieldset className="field gear-checks">
            <legend className="field-label">{S.servesField}</legend>
            {options.length === 0 && <p className="muted small">{S.servesNone}</p>}
            {options.map((o) => (
              <label key={o.k} className="gear-check">
                <input
                  type="checkbox"
                  checked={v.serves.includes(o.k)}
                  onChange={(e) =>
                    set({ ...v, serves: e.target.checked ? [...v.serves, o.k] : v.serves.filter((x) => x !== o.k) })
                  }
                />
                <span>{o.name}</span>
              </label>
            ))}
          </fieldset>
          {(racks.data?.length ?? 0) > 0 && (
            <SelectField label={S.rack} value={v.rack} onChange={(rack) => set({ ...v, rack })}>
              <option value="">{S.noRack}</option>
              {racks.data!.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </SelectField>
          )}
          <DateField label={S.since} value={v.since} today={today} onChange={(since) => set({ ...v, since })} />
          <details className="gear-fold">
            <summary>{v.power === "fixed" ? S.powerFixed : S.powerNone}</summary>
            <Chips
              label={S.powerFold}
              value={v.power}
              options={[
                { value: "fixed", label: S.powerFixed },
                { value: "none", label: S.powerNone },
              ]}
              onChange={(power) => set({ ...v, power })}
            />
          </details>
          <details className="gear-fold" open={initial.notes !== ""}>
            <summary>{S.notes}</summary>
            <TextArea label={S.notes} value={v.notes} onChange={(notes) => set({ ...v, notes })} />
          </details>
        </>
      )}
    />
  );
}

/** Stop using it (or use it again) and delete; deleting asks once. */
function EditActions({ equipment, onDone }: { equipment: EquipmentView; onDone: () => void }) {
  const retire = useRetireEquipment(equipment.id);
  const restore = useRestoreEquipment(equipment.id);
  const del = useDeleteEquipment(equipment.id);
  const [asking, setAsking] = useState(false);
  const stopped = equipment.status === "retired";
  const change = stopped ? restore : retire;
  const error = change.error ?? del.error;
  const busy = change.isPending || del.isPending;
  return (
    <div className="stack-tight gear-edit-actions">
      {error && (
        <p className="form-error" role="alert">
          {errorText(error)}
        </p>
      )}
      <button
        type="button"
        className="button-soft"
        disabled={busy}
        onClick={() => change.mutate(undefined, { onSuccess: onDone })}
      >
        {stopped ? S.restore : S.stop}
      </button>
      {asking ? (
        <div className="card stack-tight">
          <p>{S.deleteAsk(equipment.name)}</p>
          <button
            type="button"
            className="button-danger"
            disabled={busy}
            onClick={() => del.mutate(undefined, { onSuccess: onDone })}
          >
            {S.deleteConfirm}
          </button>
          <button type="button" className="button-soft" onClick={() => setAsking(false)}>
            {strings.actions.cancel}
          </button>
        </div>
      ) : (
        <button type="button" className="button-danger" disabled={busy} onClick={() => setAsking(true)}>
          {S.delete}
        </button>
      )}
    </div>
  );
}

/** Add or edit one thing of equipment. `preServe` ticks the system or vessel the sheet was opened from. */
export function EquipmentSheet({
  open,
  onClose,
  locationId,
  roomName,
  equipment,
  preServe,
}: {
  open: boolean;
  onClose: () => void;
  locationId: string;
  roomName?: string;
  equipment?: EquipmentView;
  preServe?: { type: ServeTarget; id: string };
}) {
  return (
    <Sheet open={open} title={equipment ? S.editTitle : S.addTitle} sub={roomName} onClose={onClose}>
      {open && (
        <>
          <EquipmentForm locationId={locationId} equipment={equipment} preServe={preServe} onDone={onClose} />
          {equipment && <EditActions equipment={equipment} onDone={onClose} />}
        </>
      )}
    </Sheet>
  );
}
