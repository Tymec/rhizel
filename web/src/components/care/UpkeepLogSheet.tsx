import { type CareKind, EQUIPMENT_CARE_KINDS, type MaintenanceInput } from "@rhizel/shared";
import { useState } from "react";
import { useLogCare, useUndoCare } from "../../api/careQueries";
import { isQueued } from "../../offline/queue";
import { strings } from "../../strings";
import { DateField } from "../DateField";
import { num, TextField } from "../fields";
import { rolesForKind, UsageSection, type UseRow, useUsePrefill, useUseRows } from "../gear/UsageSection";
import { Segmented } from "../kit";
import { errorText } from "../SaveForm";
import { Sheet } from "../Sheet";
import { useToast } from "../Toast";
import { kindLabel, useToday } from "./careWords";
import { slopeOk } from "./upkeep";

const U = strings.gear.upkeep;

export type UpkeepValues = {
  kind: CareKind;
  data?: { slope_pct: number };
  note?: string;
  /** Only when the day was changed. */
  at?: string;
  uses?: UseRow[];
};

type Props = {
  open: boolean;
  equipment: { id: string; name: string };
  kind: CareKind;
  /** A custom reminder's own words: they start the note. */
  text?: string | null;
  onClose: () => void;
  /**
   * An open task being done: its kind is the one logged and its text is what the log says, so there is no kind
   * choice and no note (the server takes neither with a done task).
   */
  task?: boolean;
  /** Saves; the sheet closes on success and keeps what was typed on failure. */
  onSubmit: (v: UpkeepValues) => Promise<unknown>;
};

/** Log upkeep on a piece of equipment: what, an optional slope, a note, the day and what was used. */
export function UpkeepLogSheet({ open, ...rest }: Props) {
  return open ? <Dialog {...rest} /> : null;
}

function Dialog({ equipment, kind: first, text, task = false, onClose, onSubmit }: Omit<Props, "open">) {
  const today = useToday();
  const [kind, setKind] = useState<CareKind>(first);
  const [slope, setSlope] = useState("");
  const [note, setNote] = useState(text ?? "");
  const [day, setDay] = useState(today);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const roles = rolesForKind(kind);
  const usage = useUsePrefill({ scope: { type: "equipment", id: equipment.id }, roles, enabled: roles.length > 0 });
  const [uses, setUses] = useUseRows([]);
  const slopeBad = kind === "calibrate" && !slopeOk(slope);
  const options = EQUIPMENT_CARE_KINDS.map((k) => ({
    value: k,
    label: k === "custom" ? strings.careKinds.custom! : kindLabel(k),
  }));

  const save = async () => {
    if (saving || slopeBad) return;
    setSaving(true);
    setError(null);
    try {
      await onSubmit({
        kind,
        ...(kind === "calibrate" && slope.trim() !== "" ? { data: { slope_pct: num(slope) as number } } : {}),
        ...(!task && note.trim() ? { note: note.trim() } : {}),
        ...(day !== today ? { at: new Date(`${day}T12:00:00`).toISOString() } : {}),
        ...(uses.length ? { uses } : {}),
      });
      onClose();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Sheet
      open
      title={U.logTitle}
      sub={equipment.name}
      onClose={onClose}
      footer={
        <button type="button" className="button-main" disabled={saving || slopeBad} onClick={save}>
          {strings.actions.save}
        </button>
      }
    >
      {task ? (
        <p className="muted">{kindLabel(kind, text)}</p>
      ) : (
        <Segmented label={U.what} value={kind} options={options} onChange={setKind} />
      )}
      {kind === "calibrate" && (
        <TextField
          label={U.slopePct}
          value={slope}
          onChange={setSlope}
          inputMode="decimal"
          invalid={slopeBad}
          hint={slopeBad ? U.slopeBad : undefined}
        />
      )}
      {!task && <TextField label={U.note} value={note} onChange={setNote} />}
      <DateField label={U.when} value={day} onChange={setDay} today={today} />
      <UsageSection roles={roles} value={uses} onChange={setUses} prefill={usage.prefill} recent={usage.recent} />
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </Sheet>
  );
}

/** Saves a log on a piece of equipment (queued when offline) and says so with an Undo. */
export function useLogUpkeep(equipment: { id: string; name: string }) {
  const logCare = useLogCare();
  const undo = useUndoCare();
  const toast = useToast();
  return async (v: UpkeepValues) => {
    const input: MaintenanceInput = {
      scope_type: "equipment",
      scope_id: equipment.id,
      kind: v.kind as MaintenanceInput["kind"],
      ...(v.data ? { data: v.data } : {}),
      ...(v.note ? { note: v.note } : {}),
      ...(v.at ? { at: v.at } : {}),
      ...(v.uses?.length ? { uses: v.uses } : {}),
    };
    const m = await logCare.mutateAsync(input);
    toast.show(strings.care.toast(kindLabel(v.kind, v.note), equipment.name), () =>
      undo(isQueued(m) ? m : { maintenance_id: m.id }),
    );
  };
}
