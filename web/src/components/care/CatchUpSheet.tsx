import { catchUpDefault, type TaskView } from "@rhizel/shared";
import { useRef, useState } from "react";
import { useCatchUp, useUndoCatchUp } from "../../api/careQueries";
import { isQueued } from "../../offline/queue";
import { strings } from "../../strings";
import { useWide } from "../../useWide";
import { Card } from "../kit";
import { errorText } from "../SaveForm";
import { Sheet } from "../Sheet";
import { useToast } from "../Toast";
import { kindLabel } from "./careWords";

const T = strings.catchUp;
const NAMES = 3;

type Line = { key: string; label: string; byDefault: boolean; tasks: TaskView[] };

/** One line per kind (a custom reminder by its words); a kind with both defaults gets one of each. */
function lines(tasks: TaskView[]): Line[] {
  const out = new Map<string, Line>();
  for (const t of tasks) {
    const byDefault = catchUpDefault(t);
    const key = `${t.kind}:${t.kind === "custom" ? (t.text ?? "") : ""}:${byDefault}`;
    const line = out.get(key) ?? { key, label: kindLabel(t.kind, t.text), byDefault, tasks: [] };
    line.tasks.push(t);
    out.set(key, line);
  }
  return [...out.values()];
}

const names = (tasks: TaskView[]) => {
  const all = [...new Set(tasks.map((t) => t.plant ?? t.scope.name))];
  const shown = all.slice(0, NAMES).join(", ");
  return all.length > NAMES ? `${shown} ${T.more(all.length - NAMES)}` : shown;
};

/** Catch up: a pile of late tasks on one screen. Ticked ones are skipped, the rest stay in To do. */
export function CatchUpSheet({
  tasks,
  seen,
  sub,
  onClose,
  onSaved,
}: {
  /** The late tasks, without safety checks (catchUpTasks). */
  tasks: TaskView[];
  /** When the list was loaded. */
  seen: number;
  sub: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const wide = useWide();
  const save = useCatchUp();
  const undo = useUndoCatchUp();
  const toast = useToast();
  // The lines whose tick the grower changed.
  const [changed, setChanged] = useState<ReadonlySet<string>>(new Set());
  const all = lines(tasks);
  const ticked = (l: Line) => l.byDefault !== changed.has(l.key);
  const skip = all.filter(ticked).flatMap((l) => l.tasks);
  // A ticked line moves to the other section as a new element: the focus goes with it.
  const moved = useRef<string | null>(null);
  const toggle = (key: string) => {
    moved.current = key;
    const next = new Set(changed);
    if (!next.delete(key)) next.add(key);
    setChanged(next);
  };
  const submit = () => {
    // The sheet closes at once, as a task row slides out before the server answers; a failure puts them back.
    save
      .mutateAsync({ tasks: skip, seen })
      .then((r) => {
        onSaved();
        toast.show(T.skipped(isQueued(r) ? skip.length : r.skipped.length), () => undo(r));
      })
      .catch((err: unknown) => toast.show(errorText(err)));
    onClose();
  };
  const card = (heading: (n: number) => string, list: Line[]) =>
    list.length > 0 && (
      <section className="stack-tight">
        <h3>{heading(list.reduce((n, l) => n + l.tasks.length, 0))}</h3>
        <Card>
          {list.map((l) => (
            <label key={l.key} className="kit-row">
              <input
                type="checkbox"
                ref={(el) => {
                  if (!el || moved.current !== l.key) return;
                  moved.current = null;
                  el.focus();
                }}
                aria-label={T.skipLine(l.label)}
                checked={ticked(l)}
                onChange={() => toggle(l.key)}
              />
              <span className="kit-row-main">
                <span className="kit-row-title">{l.label}</span>
                <span className="kit-row-sub">{names(l.tasks)}</span>
              </span>
              <span className="muted small tabular">{l.tasks.length}</span>
            </label>
          ))}
        </Card>
      </section>
    );
  return (
    <Sheet
      open
      title={T.title}
      sub={sub}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="button-primary" disabled={!skip.length} onClick={submit}>
            {T.skip(skip.length)}
          </button>
          {wide && (
            <button type="button" className="button-soft" onClick={onClose}>
              {strings.actions.cancel}
            </button>
          )}
        </>
      }
    >
      <div className="stack">
        <p className="muted small">{T.intro}</p>
        {all.length === 0 && <p>{T.nothing}</p>}
        {card(T.skipHeading, all.filter(ticked))}
        {card(
          T.stayHeading,
          all.filter((l) => !ticked(l)),
        )}
        <p className="muted small">{T.note}</p>
      </div>
    </Sheet>
  );
}
