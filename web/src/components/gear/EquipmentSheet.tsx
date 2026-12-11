import {
  EQUIPMENT_KINDS,
  type EquipmentInput,
  type EquipmentKind,
  type EquipmentPatch,
  type EquipmentView,
  type ScopeTarget,
  type ServeTarget,
} from "@rhizel/shared";
import { type ReactNode, useState } from "react";
import {
  useCreateEquipment,
  useDeleteEquipment,
  usePatchEquipment,
  useRestoreEquipment,
  useRetireEquipment,
} from "../../api/gearQueries";
import { useLocations, usePlants, useRacks, useSystems, useVessels } from "../../api/queries";
import { strings } from "../../strings";
import { useToday } from "../care/careWords";
import { PriceBox, priceOk, useEditPrice, useSaveNewPrice } from "../costs/PriceField";
import { DateField } from "../DateField";
import { NumberField, num, SelectField, str, TextArea, TextField } from "../fields";
import { errorText, SaveForm } from "../SaveForm";
import { Sheet, SheetFooter } from "../Sheet";

const S = strings.gear.equipment;

type Power = "fixed" | "none";
type Values = {
  name: string;
  kind: EquipmentKind;
  power: Power;
  /** As typed; "" is none. */
  watts: string;
  hours: string;
  room: string;
  /** "type:id" keys, in the order they were ticked. */
  serves: string[];
  rack: string;
  since: string;
  notes: string;
  /** A new one's price, put after it is saved (an existing one's is useEditPrice's). */
  price: string;
};

// An area pick (set by an assistant until the reach picker comes) lists by its name like any other.
const key = (type: ScopeTarget, id: string) => `${type}:${id}`;
const unkey = (k: string) => {
  const [type, id] = k.split(":") as [ScopeTarget, string];
  return { type, id };
};
const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));
/** Blank is fine; otherwise watts above 0, and hours above 0 and at most 24. */
const okWatts = (s: string) => s.trim() === "" || (Number.isFinite(num(s)) && num(s)! > 0);
const okHours = (s: string) => s.trim() === "" || (Number.isFinite(num(s)) && num(s)! > 0 && num(s)! <= 24);
const valid = (v: Values) =>
  v.name.trim() !== "" && priceOk(v.price) && (v.power === "none" || (okWatts(v.watts) && okHours(v.hours)));

const fromEquipment = (
  today: string,
  room: string,
  e?: EquipmentView,
  preServe?: { type: ServeTarget; id: string },
): Values => ({
  name: e?.name ?? "",
  kind: e?.kind ?? "light",
  power: e?.power === "none" ? "none" : "fixed",
  watts: str(e?.watts),
  hours: str(e?.hours_per_day),
  room: e?.location_id ?? room,
  serves: e ? e.serves.map((s) => key(s.type, s.id)) : preServe ? [key(preServe.type, preServe.id)] : [],
  rack: e?.rack_id ?? "",
  since: e?.in_use_since ?? today,
  notes: e?.notes ?? "",
  price: "",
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
  renderLayout,
}: {
  locationId: string;
  equipment?: EquipmentView;
  preServe?: { type: ServeTarget; id: string };
  onDone: () => void;
  renderLayout?: (body: ReactNode, actions: ReactNode) => ReactNode;
}) {
  const create = useCreateEquipment();
  const patch = usePatchEquipment(equipment?.id ?? "");
  const savePrice = useSaveNewPrice();
  const editPrice = useEditPrice({ type: "equipment", id: equipment?.id ?? "" });
  const today = useToday();
  const initial = fromEquipment(today, locationId, equipment, preServe);
  return (
    <SaveForm
      initial={initial}
      submitLabel={S.save}
      renderLayout={renderLayout}
      canSubmit={(v) => valid(v) && (!equipment || editPrice.ok)}
      onSaved={onDone}
      onSave={async (v) => {
        const serves = v.serves.map(unkey);
        const watts = num(v.watts) ?? null;
        const hours = num(v.hours) ?? null;
        if (!equipment) {
          const body: EquipmentInput = {
            location_id: locationId,
            name: v.name.trim(),
            kind: v.kind,
            power: v.power,
            ...(v.power === "fixed" && watts !== null ? { watts } : {}),
            ...(v.power === "fixed" && hours !== null ? { hours_per_day: hours } : {}),
            serves,
            ...(v.rack ? { rack_id: v.rack } : {}),
            in_use_since: v.since,
            ...(v.notes.trim() ? { notes: v.notes.trim() } : {}),
          };
          const made = await create.mutateAsync(body);
          await savePrice({ type: "equipment", id: made.id }, v.price);
          return made;
        }
        const body: EquipmentPatch = {
          ...(v.room !== initial.room ? { location_id: v.room } : {}),
          ...(v.name.trim() !== initial.name ? { name: v.name.trim() } : {}),
          ...(v.kind !== initial.kind ? { kind: v.kind } : {}),
          ...(v.power !== initial.power ? { power: v.power } : {}),
          ...(v.power === "none"
            ? v.power !== initial.power
              ? { watts: null, hours_per_day: null }
              : {}
            : {
                ...(v.watts.trim() !== initial.watts || v.power !== initial.power ? { watts } : {}),
                ...(v.hours.trim() !== initial.hours || v.power !== initial.power ? { hours_per_day: hours } : {}),
              }),
          ...(!sameSet(v.serves, initial.serves) ? { serves } : {}),
          ...(v.rack !== initial.rack ? { rack_id: v.rack || null } : {}),
          ...(v.since !== initial.since ? { in_use_since: v.since } : {}),
          ...(v.notes.trim() !== initial.notes.trim() ? { notes: v.notes.trim() } : {}),
        };
        const saved = await patch.mutateAsync(body);
        await editPrice.save();
        return saved;
      }}
      render={(v, set) => (
        <Fields v={v} set={set} equipment={equipment} today={today} initial={initial} editPrice={editPrice} />
      )}
    />
  );
}

/** The sheet's fields; racks and what it can serve follow the room picked. */
function Fields({
  v,
  set,
  equipment,
  today,
  initial,
  editPrice,
}: {
  v: Values;
  set: (v: Values) => void;
  equipment?: EquipmentView;
  today: string;
  initial: Values;
  editPrice: { text: string; setText: (v: string) => void; ready: boolean };
}) {
  const rooms = useLocations();
  const racks = useRacks(v.room);
  // In another room, what it serves now isn't on offer: the move drops it.
  const options = useServeOptions(v.room, v.room === equipment?.location_id ? equipment : undefined);
  return (
    <>
      <TextField label={S.name} required value={v.name} onChange={(name) => set({ ...v, name })} />
      {/* Kind, watts and hours: one row on wide screens, kind then the two numbers on a phone. */}
      <div className="gear-basics">
        <SelectField label={S.kind} value={v.kind} onChange={(kind) => set({ ...v, kind: kind as EquipmentKind })}>
          {EQUIPMENT_KINDS.map((k) => (
            <option key={k} value={k}>
              {strings.gear.kinds[k]}
            </option>
          ))}
        </SelectField>
        {v.power === "fixed" && (
          <div className="gear-two">
            <NumberField
              label={S.wattsField}
              unit="W"
              decimal
              value={v.watts}
              invalid={!okWatts(v.watts)}
              hint={okWatts(v.watts) ? undefined : S.wattsBad}
              onChange={(watts) => set({ ...v, watts })}
            />
            <NumberField
              label={S.hoursField}
              unit="h/day"
              decimal
              value={v.hours}
              invalid={!okHours(v.hours)}
              hint={okHours(v.hours) ? undefined : S.hoursBad}
              onChange={(hours) => set({ ...v, hours })}
            />
          </div>
        )}
      </div>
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
      <details className="gear-fold gear-more" open={initial.notes !== ""}>
        <summary>
          <span>{S.more}</span>
          <small>{v.kind === "light" ? S.moreSummaryLight : S.moreSummary}</small>
        </summary>
        <div className="gear-more-body">
          {/* Side by side on wide screens, so the dialog needs less scrolling (style guide §6.2). */}
          <div className="gear-pair-wide">
            <DateField label={S.since} value={v.since} today={today} onChange={(since) => set({ ...v, since })} />
            {equipment ? (
              <PriceBox value={editPrice.text} onChange={editPrice.setText} disabled={!editPrice.ready} />
            ) : (
              <PriceBox value={v.price} onChange={(price) => set({ ...v, price })} />
            )}
          </div>
          {equipment && (rooms.data?.length ?? 0) > 1 && (
            <SelectField
              label={S.room}
              value={v.room}
              onChange={(room) =>
                // A rack and serves belong to a room: moving starts them over (back home brings them back).
                set(
                  room === initial.room
                    ? { ...v, room, rack: initial.rack, serves: initial.serves }
                    : { ...v, room, rack: "", serves: [] },
                )
              }
            >
              {rooms.data!.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </SelectField>
          )}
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
          <Chips
            label={S.powerFold}
            value={v.power}
            options={[
              { value: "fixed", label: S.powerFixed },
              { value: "none", label: S.powerNone },
            ]}
            onChange={(power) => set({ ...v, power })}
          />
          <TextArea label={S.notes} value={v.notes} onChange={(notes) => set({ ...v, notes })} />
        </div>
      </details>
    </>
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
    <Sheet open={open} title={equipment ? S.editTitle : S.add} sub={roomName} onClose={onClose}>
      {open && (
        <>
          <EquipmentForm
            locationId={locationId}
            equipment={equipment}
            preServe={preServe}
            onDone={onClose}
            renderLayout={(body, footer) => (
              <>
                {body}
                <SheetFooter>{footer}</SheetFooter>
              </>
            )}
          />
          {equipment && <EditActions equipment={equipment} onDone={onClose} />}
        </>
      )}
    </Sheet>
  );
}
