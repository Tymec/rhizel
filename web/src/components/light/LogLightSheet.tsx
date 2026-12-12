import { ENV_RANGES, type EnvMetric } from "@rhizel/shared";
import { useState } from "react";
import { serverNow } from "../../api/client";
import { useLogEnvReading } from "../../api/envQueries";
import { strings } from "../../strings";
import { useToday } from "../care/careWords";
import { DateField } from "../DateField";
import { NumberField, num, SelectField, TextField } from "../fields";
import { errorText } from "../SaveForm";
import { Sheet } from "../Sheet";
import { TimeField } from "../TimeField";
import { useToast } from "../Toast";

const T = strings.light;

/** What a reading is about: a thing in the app. A batch is read on its vessel by the server. */
export type LightThing = {
  type: "plant" | "system" | "vessel" | "batch" | "area" | "equipment";
  id: string;
  name: string;
};

const two = (n: number) => String(n).padStart(2, "0");
const hhmm = (d: Date) => `${two(d.getHours())}:${two(d.getMinutes())}`;

/**
 * Logs a hand reading: lux for a plant, tray or space, or a heater's probe temperature. "Now" unless a day or time is
 * picked; never in the future. When the thing stands in an area, one line switches to the whole area. Offline it waits
 * in the queue like a care log.
 */
export function LogLightSheet({
  open,
  onClose,
  thing,
  area,
  metric = "lux",
  choices,
}: {
  open: boolean;
  onClose: () => void;
  thing: LightThing;
  /** The area the thing stands in, if any. */
  area?: { id: string; name: string } | null;
  metric?: EnvMetric;
  /** Where it could be read, when the opener has no one thing (a lamp's page): the first is preset. */
  choices?: LightThing[];
}) {
  const log = useLogEnvReading();
  const toast = useToast();
  const today = useToday();
  const [whole, setWhole] = useState(false);
  const [value, setValue] = useState("");
  const [note, setNote] = useState("");
  const [day, setDay] = useState<string | null>(null);
  const [time, setTime] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pick, setPick] = useState<string | null>(null);
  const picked = choices?.find((c) => `${c.type}:${c.id}` === pick);
  const target: LightThing = whole && area ? { type: "area", id: area.id, name: area.name } : (picked ?? thing);
  const [min, max] = ENV_RANGES[metric];
  const typed = num(value);
  const ok = typed !== undefined && Number.isFinite(typed) && typed >= min && typed <= max;
  const when = day !== null || time !== null ? new Date(`${day ?? today}T${time ?? hhmm(serverNow())}:00`) : null;
  const future = when !== null && when.getTime() > serverNow().getTime() + 60_000;
  const close = () => {
    setValue("");
    setNote("");
    setDay(null);
    setTime(null);
    setWhole(false);
    setPick(null);
    setError(null);
    onClose();
  };
  const save = async () => {
    if (!ok || future || log.isPending) return;
    setError(null);
    try {
      await log.mutateAsync({
        target_type: target.type,
        target_id: target.id,
        metric,
        value: typed,
        ...(when ? { time: when.toISOString() } : {}),
        ...(note.trim() ? { note: note.trim() } : {}),
      });
      toast.show(T.saved);
      close();
    } catch (err) {
      setError(errorText(err));
    }
  };
  return (
    <Sheet
      open={open}
      title={metric === "lux" ? T.logTitle : T.probeTitle}
      sub={target.name}
      onClose={close}
      footer={
        <button type="button" className="button-main" disabled={!ok || future || log.isPending} onClick={save}>
          {T.save}
        </button>
      }
    >
      <form
        className="form"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        {choices && choices.length > 1 && (
          <SelectField label={T.where} value={`${target.type}:${target.id}`} onChange={setPick}>
            {choices.map((c) => (
              <option key={`${c.type}:${c.id}`} value={`${c.type}:${c.id}`}>
                {c.name}
              </option>
            ))}
          </SelectField>
        )}
        <NumberField
          label={metric === "lux" ? T.luxField : T.probeField}
          required
          unit={metric === "lux" ? "lx" : "°C"}
          decimal={metric !== "lux"}
          value={value}
          invalid={value !== "" && !ok}
          hint={value !== "" && !ok ? (metric === "lux" ? T.luxBad : T.probeBad) : undefined}
          onChange={setValue}
        />
        <div className="gear-two">
          <DateField label={T.when} value={day ?? today} today={today} onChange={setDay} />
          <TimeField label={T.time} value={time ?? hhmm(serverNow())} onSave={setTime} />
        </div>
        {future && (
          <p className="form-error" role="alert">
            {T.futureTime}
          </p>
        )}
        <TextField label={T.note} value={note} onChange={setNote} maxLength={500} placeholder={T.optional} />
        {area && thing.type !== "area" && (
          <button type="button" className="link-button" onClick={() => setWhole(!whole)}>
            {whole ? T.thing(thing.name) : T.whole(area.name)}
          </button>
        )}
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
      </form>
    </Sheet>
  );
}
