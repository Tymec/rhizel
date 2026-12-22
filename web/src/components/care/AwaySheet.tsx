import { addDays, isAway, todayIn } from "@rhizel/shared";
import { useState } from "react";
import { useAway, useSettings } from "../../api/careQueries";
import { strings } from "../../strings";
import { useWide } from "../../useWide";
import { DateField } from "../DateField";
import { errorText } from "../SaveForm";
import { Sheet } from "../Sheet";

const T = strings.away;

/** "I'm away": the last day away, and what that does and doesn't pause. While away it moves the end. */
export function AwaySheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  return open ? <Away onClose={onClose} /> : null;
}

function Away({ onClose }: { onClose: () => void }) {
  const settings = useSettings().data;
  const save = useAway();
  const wide = useWide();
  const today = todayIn(settings?.timezone);
  const current = isAway(settings?.away, today) ? settings!.away!.until : null;
  const [picked, setPicked] = useState<string | null>(null);
  const until = picked ?? current ?? addDays(today, 7);
  const submit = () => save.mutate(until, { onSuccess: onClose });
  return (
    <Sheet
      open
      title={T.title}
      onClose={onClose}
      footer={
        <>
          {wide && (
            <button type="button" className="button-soft" onClick={onClose}>
              {strings.actions.cancel}
            </button>
          )}
          <button type="button" className="button-primary" disabled={save.isPending} onClick={submit}>
            {current ? T.save : T.start}
          </button>
        </>
      }
    >
      <div className="stack">
        <DateField label={T.until} value={until} onChange={setPicked} today={today} future />
        {(
          [
            [T.paused, T.pausedText],
            [T.never, T.neverText],
            [T.unchanged, T.unchangedText],
          ] as const
        ).map(([head, text]) => (
          <p key={head}>
            <b>{head}</b>
            <br />
            <span className="muted small">{text}</span>
          </p>
        ))}
        {save.error && <p className="form-error">{errorText(save.error)}</p>}
      </div>
    </Sheet>
  );
}
