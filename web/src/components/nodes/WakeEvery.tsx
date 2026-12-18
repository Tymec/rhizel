import { WAKE_MAX_S, WAKE_MIN_S, WAKE_PRESETS_S } from "@rhizel/shared";
import { useState } from "react";
import { useUpdateNode } from "../../api/nodeQueries";
import { strings } from "../../strings";
import { NumberField, num } from "../fields";
import { errorText } from "../SaveForm";
import { useToast } from "../Toast";

const N = strings.nodes;

/** A battery node's wake interval on its page: saves at once. */
export function WakeEvery({ id, value }: { id: string; value: number | null }) {
  const update = useUpdateNode(id);
  const toast = useToast();
  return (
    <WakeChips
      value={value}
      disabled={update.isPending}
      onChange={(report_s, done) =>
        update.mutate({ report_s }, { onError: (err) => toast.show(errorText(err)), onSuccess: done })
      }
    />
  );
}

/** Wake interval chips: presets, or minutes between 1 and 24 h (FW-PWR-01). `done` closes the minutes box. */
export function WakeChips({
  value,
  onChange,
  disabled,
}: {
  value: number | null;
  onChange: (report_s: number, done: () => void) => void;
  disabled?: boolean;
}) {
  const [custom, setCustom] = useState(false);
  const [mins, setMins] = useState("");
  const send = (report_s: number) => onChange(report_s, () => setCustom(false));
  const isPreset = value !== null && (WAKE_PRESETS_S as readonly number[]).includes(value);
  const m = num(mins);
  const valid = m !== undefined && m * 60 >= WAKE_MIN_S && m * 60 <= WAKE_MAX_S && Number.isInteger(m);
  const submit = () => {
    if (valid && !disabled) send(m * 60);
  };
  return (
    <div className="stack-tight">
      <div className="chip-row wake-grid" role="group" aria-label={N.wakeEvery}>
        {WAKE_PRESETS_S.map((s) => (
          <button
            key={s}
            type="button"
            className="chip-button"
            aria-pressed={value === s && !custom}
            disabled={disabled}
            onClick={() => send(s)}
          >
            {N.wakeLabel(s)}
          </button>
        ))}
        {/* An own interval is a chip of its own: tapping it reopens the box, and Other… stays for the next one. */}
        {value !== null && !isPreset && (
          <button
            type="button"
            className="chip-button"
            aria-pressed={!custom}
            disabled={disabled}
            onClick={() => {
              setMins(String(Math.round(value / 60)));
              setCustom(true);
            }}
          >
            {N.wakeLabel(value)}
          </button>
        )}
        <button
          type="button"
          className="chip-button"
          aria-pressed={custom}
          aria-expanded={custom}
          disabled={disabled}
          onClick={() => setCustom((c) => !c)}
        >
          {N.custom}
        </button>
      </div>
      {custom && (
        // Not a <form>: this sits inside the template editor's form, and Enter must not save the template.
        <div
          className="node-custom"
          role="group"
          aria-label={N.wakeEvery}
          onKeyDown={(e) => {
            if (e.key !== "Enter") return;
            e.preventDefault();
            e.stopPropagation();
            submit();
          }}
        >
          <NumberField label={N.minutes} hint={N.customHint} value={mins} onChange={setMins} />
          <button type="button" className="button-soft" disabled={!valid || disabled} onClick={submit}>
            {N.setMinutes}
          </button>
        </div>
      )}
    </div>
  );
}
