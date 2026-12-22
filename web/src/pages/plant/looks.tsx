import { type TimelineEvent, todayIn } from "@rhizel/shared";
import { type ReactNode, useId } from "react";
import { useAddHealthScore, usePatchHealthScore, useUndoEntry } from "../../api/plantQueries";
import { useToday } from "../../components/care/careWords";
import { DateField } from "../../components/DateField";
import { Segmented } from "../../components/kit";
import { SaveForm } from "../../components/SaveForm";
import { SheetFooter } from "../../components/Sheet";
import { useToast } from "../../components/Toast";
import { strings } from "../../strings";
import { useWide } from "../../useWide";

const S = strings.looks;
const SCORES = ["1", "2", "3", "4", "5"] as const;

export const scoreOf = (e: TimelineEvent) => (e.data as { score: number }).score;

/** The newest logged score by its time, or null when there is none. */
export function newestScore(events: TimelineEvent[]): TimelineEvent | null {
  let newest: TimelineEvent | null = null;
  for (const e of events)
    if (e.kind === "health_score" && (!newest || Date.parse(e.time) > Date.parse(newest.time))) newest = e;
  return newest;
}

/** A picked day in the phone's zone at the clock time of `clock`, so two scores for one day keep their order. */
function onDay(day: string, clock: Date): string {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  const at = new Date(clock);
  at.setFullYear(y, m - 1, d);
  return at.toISOString();
}

type Values = { score: (typeof SCORES)[number] | ""; day: string };

function Fields({ v, set, today }: { v: Values; set: (v: Values) => void; today: string }) {
  const hint = useId();
  return (
    <>
      <div className="field">
        <span className="field-label">{S.question}</span>
        <Segmented<Values["score"]>
          label={S.question}
          describedBy={hint}
          value={v.score}
          onChange={(score) => set({ ...v, score })}
          options={SCORES.map((n) => ({ value: n, label: n, name: S.names[n] }))}
        />
        <small id={hint} className="muted score-hint">
          {S.hints.map((h) => (
            <span key={h}>{h}</span>
          ))}
        </small>
      </div>
      <DateField label={S.when} value={v.day} today={today} onChange={(day) => set({ ...v, day })} />
    </>
  );
}

/** How the plant looks today, 1 to 5. */
export function LooksForm({ plantId, onDone }: { plantId: string; onDone: () => void }) {
  const add = useAddHealthScore(plantId);
  const undo = useUndoEntry(plantId);
  const toast = useToast();
  const wide = useWide();
  const today = useToday();
  return (
    <SaveForm<Values>
      initial={{ score: "", day: today }}
      canSubmit={(v) => v.score !== ""}
      onSave={async (v) => {
        const score = Number(v.score);
        const r = await add.mutateAsync({ score, ...(v.day !== today && { at: onDay(v.day, new Date()) }) });
        return { id: r.id, score };
      }}
      onSaved={(result) => {
        const { id, score } = result as { id: string; score: number };
        onDone();
        toast.show(strings.timeline.score(score), () => undo({ kind: "health_score", entryId: id }));
      }}
      renderLayout={(body, actions) => (
        <>
          {body}
          <SheetFooter>
            {wide && (
              <button type="button" className="link-button" onClick={onDone}>
                {strings.actions.cancel}
              </button>
            )}
            {actions}
          </SheetFooter>
        </>
      )}
      render={(v, set) => <Fields v={v} set={set} today={today} />}
    />
  );
}

/** Correct a logged score from History: the score and the day. `remove` fills the footer's other side. */
export function LooksEditForm({
  plantId,
  event,
  onDone,
  deleting,
  remove,
}: {
  plantId: string;
  event: TimelineEvent;
  onDone: () => void;
  /** A delete is running: no saving meanwhile. */
  deleting: boolean;
  remove: (saving: boolean) => ReactNode;
}) {
  const patch = usePatchHealthScore(plantId, event.id.split(":")[1]!);
  const today = useToday();
  const score = String(scoreOf(event)) as Values["score"];
  const day = todayIn(undefined, new Date(event.time));
  return (
    <SaveForm<Values>
      initial={{ score, day }}
      canSubmit={() => !deleting}
      onSave={async (v) => {
        const changed = {
          ...(v.score !== score && { score: Number(v.score) }),
          ...(v.day !== day && { at: onDay(v.day, new Date(event.time)) }),
        };
        if (Object.keys(changed).length) await patch.mutateAsync(changed);
      }}
      onSaved={onDone}
      renderLayout={(body, actions) => (
        <>
          {body}
          <SheetFooter>
            <div className="sheet-foot-split">
              {remove(patch.isPending)}
              {actions}
            </div>
          </SheetFooter>
        </>
      )}
      render={(v, set) => <Fields v={v} set={set} today={today} />}
    />
  );
}
