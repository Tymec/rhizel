import {
  EQUIPMENT_KINDS,
  type EquipmentDetail,
  type EquipmentInput,
  type EquipmentKind,
  type EquipmentPatch,
  type EquipmentView,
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
import { useLocations, useRacks } from "../../api/queries";
import { usedWattsPreview } from "../../energy";
import { aliasesChanged } from "../../lib/aliases";
import { strings } from "../../strings";
import { CameraSheet } from "../cameras/CameraSheet";
import { useToday } from "../care/careWords";
import { PriceBox, priceOk, useEditPrice, useSaveNewPrice } from "../costs/PriceField";
import { DateField } from "../DateField";
import { useDeviceReadings } from "../external/useDeviceReadings";
import { NumberField, num, SelectField, str, TextArea, TextField } from "../fields";
import { OtherNames } from "../OtherNames";
import { errorText, SaveForm } from "../SaveForm";
import { Sheet, SheetFooter } from "../Sheet";
import { BesidePicker } from "./BesidePicker";
import { levelWord } from "./gearState";
import { FirstLevelQuestion, LevelSchedule } from "./LevelSchedule";
import {
  answeredWatts,
  hasLevelSection,
  hoursOf,
  type LevelValues,
  levelBody,
  levelForKind,
  levelFraction,
  levelFrom,
  levelProblems,
  needsQuestion,
} from "./levelState";
import { MeasuredWatts } from "./MeasuredWatts";
import { ReachPicker } from "./ReachPicker";
import { cleanServes, reachedKeys, reachKey, sameSet, unkey } from "./reach";
import { useRoomThings } from "./useRoomThings";

const S = strings.gear.equipment;

type Power = "fixed" | "none" | "metered";
type Values = {
  name: string;
  kind: EquipmentKind;
  power: Power;
  /** As typed; "" is none. */
  watts: string;
  hours: string;
  room: string;
  /** The whole room, or the picks in `serves`. */
  wholeRoom: boolean;
  /** The grower chose between the two; until then a new fan starts on the whole room and anything else on picks. */
  reachTouched: boolean;
  /** "type:id" keys (areas too), in the order they were ticked. */
  serves: string[];
  /** Lights: the reached things that sit beside it, not under it. */
  beside: string[];
  rack: string;
  since: string;
  notes: string;
  /** A new one's price, put after it is saved (an existing one's is useEditPrice's). */
  price: string;
  /** Level, times, set point and measured watts. */
  lv: LevelValues;
  /** Other names; only an existing one's are edited here. */
  aliases: string[];
};

/** Blank is fine; otherwise watts above 0, and hours above 0 and at most 24. */
const okWatts = (s: string) => s.trim() === "" || (Number.isFinite(num(s)) && num(s)! > 0);
const okHours = (s: string) => s.trim() === "" || (Number.isFinite(num(s)) && num(s)! > 0 && num(s)! <= 24);
const scheduled = (v: Values) => v.kind === "light" && hoursOf(v.lv) !== null;
const noProblems = (v: Values) => Object.keys(levelProblems(v.kind, v.lv)).length === 0;
/** A tool draws no power and reaches nothing, whatever the power chips were left on (they come back with the kind). */
const isTool = (v: Pick<Values, "kind">) => v.kind === "tool";
const powerOf = (v: Values): Power => (isTool(v) ? "none" : v.power);
const valid = (v: Values) =>
  v.name.trim() !== "" &&
  priceOk(v.price) &&
  noProblems(v) &&
  (powerOf(v) === "none" || (okWatts(v.watts) && (scheduled(v) || okHours(v.hours))));

const fromEquipment = (
  today: string,
  room: string,
  e?: EquipmentView,
  preServe?: { type: ServeTarget; id: string },
): Values => ({
  name: e?.name ?? "",
  kind: e?.kind ?? "light",
  power: e?.power === "none" ? "none" : e?.power === "metered" ? "metered" : "fixed",
  watts: str(e?.watts),
  hours: str(e?.hours_per_day),
  room: e?.location_id ?? room,
  wholeRoom: e?.whole_room ?? false,
  reachTouched: Boolean(e || preServe),
  serves: e ? e.serves.map((s) => reachKey(s.type, s.id)) : preServe ? [reachKey(preServe.type, preServe.id)] : [],
  beside: (e?.beside ?? []).map((b) => reachKey(b.type, b.id)),
  rack: e?.rack_id ?? "",
  since: e?.in_use_since ?? today,
  notes: e?.notes ?? "",
  price: "",
  lv: levelFrom(e),
  aliases: e?.aliases ?? [],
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

function EquipmentForm({
  locationId,
  roomName,
  equipment,
  preServe,
  onDone,
  onCamera,
  renderLayout,
}: {
  locationId: string;
  roomName?: string;
  equipment?: EquipmentView;
  preServe?: { type: ServeTarget; id: string };
  onDone: () => void;
  /** A new item's kind was set to camera: it has its own form. */
  onCamera: (name: string) => void;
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
      submitLabel={equipment ? S.save : S.addConfirm}
      renderLayout={renderLayout}
      canSubmit={(v) =>
        valid(v) &&
        (!equipment || editPrice.ok) &&
        (powerOf(v) === "none" ||
          !needsQuestion(v.kind, v.lv, initial.lv, equipment, num(v.watts), true) ||
          v.lv.answer !== "")
      }
      onSaved={onDone}
      onSave={async (v) => {
        const tool = isTool(v);
        const power = powerOf(v);
        const serves = tool ? [] : v.serves.map(unkey);
        const beside = v.kind === "light" ? v.beside.map((k) => unkey(k) as { type: ServeTarget; id: string }) : [];
        const watts = num(v.watts) ?? null;
        const hours = num(v.hours) ?? null;
        if (!equipment) {
          const body: EquipmentInput = {
            location_id: locationId,
            name: v.name.trim(),
            kind: v.kind,
            power,
            ...(power !== "none" && watts !== null ? { watts } : {}),
            ...(power !== "none" && hours !== null && !scheduled(v) ? { hours_per_day: hours } : {}),
            ...levelBody(v.kind, power === "none" ? { ...v.lv, measured: "" } : v.lv, null),
            ...(v.wholeRoom && !tool ? { whole_room: true } : { serves }),
            ...(beside.length > 0 ? { beside } : {}),
            ...(v.rack ? { rack_id: v.rack } : {}),
            in_use_since: v.since,
            ...(v.notes.trim() ? { notes: v.notes.trim() } : {}),
          };
          const made = await create.mutateAsync(body);
          await savePrice({ type: "equipment", id: made.id }, v.price);
          return made;
        }
        // Turning a thing into a tool drops its reach and its power in the same patch (the server refuses either left).
        const toTool = tool && (initial.kind !== "tool" || initial.wholeRoom || initial.serves.length > 0);
        const reachChanged =
          toTool || v.wholeRoom !== initial.wholeRoom || (!v.wholeRoom && !sameSet(v.serves, initial.serves));
        const ask = power !== "none" && needsQuestion(v.kind, v.lv, initial.lv, equipment, watts ?? undefined, true);
        const state = levelBody(v.kind, power === "none" ? { ...v.lv, measured: "" } : v.lv, initial.lv);
        const body: EquipmentPatch = {
          ...(v.room !== initial.room ? { location_id: v.room } : {}),
          ...(v.name.trim() !== initial.name ? { name: v.name.trim() } : {}),
          ...(v.kind !== initial.kind ? { kind: v.kind } : {}),
          ...(power !== powerOf(initial) || (tool && initial.power !== "none") ? { power } : {}),
          ...(power === "none"
            ? power !== powerOf(initial) || (tool && initial.power !== "none")
              ? { watts: null, hours_per_day: null }
              : {}
            : {
                // The first level resends the watts (as typed, or scaled to full power by the answer).
                ...(ask && watts !== null
                  ? { watts: answeredWatts(v.kind, v.lv, watts) }
                  : v.watts.trim() !== initial.watts || power !== powerOf(initial)
                    ? { watts }
                    : {}),
                ...(!scheduled(v) && (v.hours.trim() !== initial.hours || power !== powerOf(initial))
                  ? { hours_per_day: hours }
                  : {}),
              }),
          ...state,
          ...(reachChanged ? (v.wholeRoom && !tool ? { whole_room: true } : { whole_room: false, serves }) : {}),
          // A light's beside tags go with any change of reach (those it no longer reaches are already dropped).
          ...(v.kind === "light" && (reachChanged || !sameSet(v.beside, initial.beside)) ? { beside } : {}),
          ...(v.rack !== initial.rack ? { rack_id: v.rack || null } : {}),
          ...(v.since !== initial.since ? { in_use_since: v.since } : {}),
          ...(v.notes.trim() !== initial.notes.trim() ? { notes: v.notes.trim() } : {}),
          ...(aliasesChanged(initial.aliases, v.aliases) ? { aliases: v.aliases } : {}),
        };
        const saved = await patch.mutateAsync(body);
        await editPrice.save();
        return saved;
      }}
      render={(v, set) => (
        <Fields
          v={v}
          set={set}
          equipment={equipment}
          onCamera={onCamera}
          roomName={roomName}
          fromThing={Boolean(preServe)}
          today={today}
          initial={initial}
          editPrice={editPrice}
        />
      )}
    />
  );
}

/** The sheet's fields; racks and what it can serve follow the room picked. */
function Fields({
  v,
  set,
  equipment,
  roomName: roomNameFallback = "",
  fromThing,
  today,
  initial,
  editPrice,
  onCamera,
}: {
  onCamera: (name: string) => void;
  v: Values;
  set: (v: Values) => void;
  equipment?: EquipmentView;
  roomName?: string;
  fromThing: boolean;
  today: string;
  initial: Values;
  editPrice: { text: string; setText: (v: string) => void; ready: boolean };
}) {
  const rooms = useLocations();
  const racks = useRacks(v.room);
  const { things, ready } = useRoomThings(v.room);
  const roomName = rooms.data?.find((r) => r.id === v.room)?.name ?? roomNameFallback;
  const watts = num(v.watts);
  const tool = isTool(v);
  const powered = powerOf(v) !== "none";
  const plugWatts = useDeviceReadings("equipment", equipment?.id ?? "", Boolean(equipment)).find(
    (p) => p.reading.metric === "watts",
  );
  const question = powered && needsQuestion(v.kind, v.lv, initial.lv, equipment, watts, true);
  // What the cost sum used: the watts at the level, times the hours the schedule or the field gives.
  const usedW = usedWattsPreview({
    watts: watts ?? null,
    level: levelFraction(v.kind, v.lv) === null ? null : Number(v.lv.level),
    levelMax: v.kind === "light" ? 100 : v.lv.levelMax === "" ? null : Number(v.lv.levelMax),
    measuredWatts: num(v.lv.measured) ?? null,
    measuredLevel:
      v.lv.measured !== "" && equipment?.measured_watts === num(v.lv.measured)
        ? (equipment?.measured_level ?? null)
        : levelFraction(v.kind, v.lv) === null
          ? null
          : Number(v.lv.level),
  });
  const hoursUsed = hoursOf(v.lv) ?? num(v.hours);
  const costNote =
    equipment && powered && usedW !== null && hoursUsed
      ? strings.gear.equipment.level.costNote(
          Math.round(usedW * 10) / 10,
          hoursUsed,
          Math.round(((usedW * hoursUsed) / 1000) * 100) / 100,
        )
      : null;
  // A change of reach: the picks a ticked area now covers go (they'd be split twice), and so do beside tags on
  // things it no longer reaches. Waits for the room to load, so nothing is pruned against an empty list.
  const reach = (next: Partial<Pick<Values, "wholeRoom" | "serves" | "beside" | "reachTouched">>) => {
    const m = { ...v, ...next };
    if (!ready) return set(m);
    const serves = cleanServes(m, things);
    const reached = reachedKeys({ wholeRoom: m.wholeRoom, serves }, things);
    set({ ...m, serves, beside: m.beside.filter((k) => reached.has(k)) });
  };
  const reached = reachedKeys({ wholeRoom: v.wholeRoom, serves: v.serves }, things);
  const currentNames = Object.fromEntries((equipment?.serves ?? []).map((s) => [reachKey(s.type, s.id), s.name]));
  return (
    <>
      <TextField label={S.name} required value={v.name} onChange={(name) => set({ ...v, name })} />
      {/* Kind, watts and hours: one row on wide screens, kind then the two numbers on a phone. */}
      <div className="gear-basics">
        <SelectField
          label={S.kind}
          value={v.kind}
          // A camera with a picture address stays a camera.
          disabled={Boolean(equipment?.camera)}
          onChange={(kind) => {
            if (kind === "camera" && !equipment) return onCamera(v.name);
            // A new fan starts on the whole room, anything else on picks, until the grower chooses.
            set({
              ...v,
              kind: kind as EquipmentKind,
              lv: levelForKind(kind as EquipmentKind, v.lv),
              ...(v.reachTouched ? {} : { wholeRoom: kind === "fan" }),
            });
          }}
        >
          {EQUIPMENT_KINDS.map((k) => (
            <option key={k} value={k}>
              {strings.gear.kinds[k]}
            </option>
          ))}
        </SelectField>
        {powered && (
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
            {v.kind === "light" && hoursOf(v.lv) !== null ? (
              <TextField
                label={strings.gear.equipment.level.hours}
                value={strings.gear.equipment.level.hoursFromSchedule(hoursOf(v.lv)!)}
                onChange={() => {}}
                disabled
              />
            ) : (
              <NumberField
                label={S.hoursField}
                unit="h/day"
                decimal
                value={v.hours}
                invalid={!okHours(v.hours)}
                hint={okHours(v.hours) ? undefined : S.hoursBad}
                onChange={(hours) => set({ ...v, hours })}
              />
            )}
          </div>
        )}
      </div>
      {powered && <MeasuredWatts kind={v.kind} v={v.lv} set={(lv) => set({ ...v, lv })} equipment={equipment} />}
      {hasLevelSection(v.kind) && <LevelSchedule kind={v.kind} v={v.lv} set={(lv) => set({ ...v, lv })} />}
      {question && (
        <FirstLevelQuestion
          watts={watts!}
          levelText={levelWord(Number(v.lv.level), v.kind === "fan" ? Number(v.lv.levelMax) : null)}
          fullWatts={Math.round((watts! / levelFraction(v.kind, v.lv)!) * 100) / 100}
          usedAtLevel={Math.round(watts! * levelFraction(v.kind, v.lv)! * 10) / 10}
          answer={v.lv.answer}
          onChange={(answer) => set({ ...v, lv: { ...v.lv, answer } })}
        />
      )}
      {costNote && <p className="muted small">{costNote}</p>}
      {v.power === "metered" && !tool && <p className="muted small">{strings.external.plug.power.estimateHint}</p>}
      {!tool && (
        <ReachPicker
          {...(v.kind === "camera"
            ? { label: strings.cameras.looksAt, wholeNote: strings.cameras.wholeRoomNote(roomName) }
            : {})}
          roomName={roomName}
          things={things}
          wholeRoom={v.wholeRoom}
          serves={v.serves}
          currentNames={currentNames}
          fromThing={fromThing}
          onWholeRoom={(wholeRoom) => reach({ wholeRoom, reachTouched: true })}
          onServes={(serves) => reach({ serves })}
        />
      )}
      <details className="gear-fold gear-more" open={initial.notes !== ""}>
        <summary>
          <span>{S.more}</span>
          <small>{v.kind === "light" ? S.moreSummaryLight : S.moreSummary}</small>
        </summary>
        <div className="gear-more-body">
          {v.kind === "light" && (
            <BesidePicker
              things={things}
              reached={reached}
              beside={v.beside}
              onChange={(beside) => set({ ...v, beside })}
            />
          )}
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
                    ? { ...v, room, rack: initial.rack, serves: initial.serves, beside: initial.beside }
                    : { ...v, room, rack: "", serves: [], beside: [] },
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
          {!tool && (
            <Chips
              label={S.powerFold}
              value={v.power}
              options={[
                { value: "fixed", label: S.powerFixed },
                ...(plugWatts || v.power === "metered"
                  ? [{ value: "metered" as const, label: strings.external.plug.power.metered }]
                  : []),
                { value: "none", label: S.powerNone },
              ]}
              onChange={(power) => set({ ...v, power })}
            />
          )}
          <TextArea label={S.notes} value={v.notes} onChange={(notes) => set({ ...v, notes })} />
          {equipment && (
            <OtherNames value={v.aliases} onChange={(aliases) => set({ ...v, aliases })} ownName={v.name} />
          )}
        </div>
      </details>
    </>
  );
}

/** The equipment page's view also says what a delete takes with it. */
type Editable = EquipmentView & Pick<EquipmentDetail, "delete_counts">;

/** Stop using it (or use it again) and delete; deleting asks once. */
function EditActions({ equipment, onDone }: { equipment: Editable; onDone: () => void }) {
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
          <p>{S.deleteAsk(equipment.name, equipment.reading_count, equipment.delete_counts?.stills)}</p>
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
  equipment?: Editable;
  preServe?: { type: ServeTarget; id: string };
}) {
  const [camera, setCamera] = useState<string | null>(null);
  const close = () => {
    setCamera(null);
    onClose();
  };
  if (camera !== null && open)
    return (
      <CameraSheet
        open
        locationId={locationId}
        roomName={roomName}
        initialName={camera}
        preServe={preServe}
        onClose={close}
      />
    );
  return (
    <Sheet open={open} title={equipment ? S.editTitle : S.add} sub={roomName} onClose={onClose}>
      {open && (
        <>
          <EquipmentForm
            locationId={locationId}
            roomName={roomName}
            equipment={equipment}
            preServe={preServe}
            onDone={onClose}
            onCamera={setCamera}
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
