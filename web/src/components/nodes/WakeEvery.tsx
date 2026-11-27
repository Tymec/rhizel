import { WAKE_MAX_S, WAKE_MIN_S, WAKE_PRESETS_S } from "@rhizel/shared";
import { useState } from "react";
import { useUpdateNode } from "../../api/nodeQueries";
import { strings } from "../../strings";
import { NumberField, num } from "../fields";
import { errorText } from "../SaveForm";
import { useToast } from "../Toast";

const N = strings.nodes;

/** A battery node's wake interval: presets, or minutes between 1 and 24 h (FW-PWR-01). */
export function WakeEvery({ id, value }: { id: string; value: number | null }) {
  const update = useUpdateNode(id);
  const toast = useToast();
  const [custom, setCustom] = useState(false);
  const [mins, setMins] = useState("");
  const send = (report_s: number) =>
    update.mutate({ report_s }, { onError: (err) => toast.show(errorText(err)), onSuccess: () => setCustom(false) });
  const isPreset = value !== null && (WAKE_PRESETS_S as readonly number[]).includes(value);
  const m = num(mins);
  const valid = m !== undefined && m * 60 >= WAKE_MIN_S && m * 60 <= WAKE_MAX_S && Number.isInteger(m);
  return (
    <div className="stack-tight">
      <div className="chip-row wake-grid" role="group" aria-label={N.wakeEvery}>
        {WAKE_PRESETS_S.map((s) => (
          <button
            key={s}
            type="button"
            className="chip-button"
            aria-pressed={value === s}
            disabled={update.isPending}
            onClick={() => send(s)}
          >
            {N.wakeLabel(s)}
          </button>
        ))}
        <button
          type="button"
          className="chip-button"
          aria-pressed={custom || (value !== null && !isPreset)}
          onClick={() => setCustom(true)}
        >
          {custom || isPreset || value === null ? N.custom : N.wakeLabel(value)}
        </button>
      </div>
      {custom && (
        <form
          className="node-custom"
          onSubmit={(e) => {
            e.preventDefault();
            if (valid) send(m * 60);
          }}
        >
          <NumberField label={N.minutes} hint={N.customHint} value={mins} onChange={setMins} />
          <button type="submit" className="button-soft" disabled={!valid || update.isPending}>
            {N.save}
          </button>
        </form>
      )}
    </div>
  );
}
