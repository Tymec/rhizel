import { isAway, isSafetyCheck, type Settings, staysWhileAway, type TaskView, todayIn } from "@rhizel/shared";
import { useState } from "react";
import { useAway } from "../../api/careQueries";
import { strings } from "../../strings";
import { Card, useStoredChoice } from "../kit";
import { errorText } from "../SaveForm";
import { useToast } from "../Toast";
import { catchUpTasks, LATE_DAYS, LATE_MIN, shortDay } from "./away";
import { CatchUpSheet } from "./CatchUpSheet";

const T = strings.away;

/**
 * What Today does about time away: the tasks it folds out of the lists, and the card on top that says why
 * (away, back from away, or a pile of late tasks) with Catch up. A safety check is never folded or listed, and low
 * water a sensor found stays out of the fold while away.
 */
export function useAwayToday(tasks: TaskView[] | undefined, seen: number, settings: Settings | undefined) {
  const list = tasks ?? [];
  const today = todayIn(settings?.timezone);
  const span = settings?.away;
  const away = isAway(span, today);
  const save = useAway();
  const toast = useToast();
  // Which card the grower put away, on this device: the trip it was for, or the day the pile was shown.
  const [trip, setTrip] = useStoredChoice<string>("rz-away-dismissed", "");
  const [pileDay, setPileDay] = useStoredChoice<string>("rz-late-dismissed", "");
  const [catching, setCatching] = useState(false);
  const late = catchUpTasks(list);
  const inTrip = (t: TaskView) => !!span && t.due >= span.from && t.due <= span.until;
  const cameDue = late.filter(inTrip).length;
  const welcome = !!settings && !away && !!span && cameDue > 0 && trip !== span.until;
  const pile =
    !!settings &&
    !away &&
    !welcome &&
    late.length >= LATE_MIN &&
    late.some((t) => t.late_days > LATE_DAYS) &&
    pileDay !== today;
  // Putting the welcome away must not bring up the pile card in its place.
  const dismiss = () => {
    if (welcome) setTrip(span!.until);
    setPileDay(today);
  };

  const folded = away
    ? list.filter((t) => !staysWhileAway(t))
    : welcome || pile
      ? list.filter((t) => t.state === "overdue" && !isSafetyCheck(t.kind))
      : [];

  const card = away ? (
    <Card pad className="stack-tight">
      <h2>{T.cardTitle(shortDay(span!.until))}</h2>
      <p className="muted small">{T.cardText}</p>
      <div className="form-actions">
        <button
          type="button"
          className="button-soft"
          disabled={save.isPending}
          onClick={() => save.mutate(null, { onError: (err) => toast.show(errorText(err)) })}
        >
          {T.back}
        </button>
      </div>
    </Card>
  ) : welcome || pile ? (
    <Card pad className="stack-tight">
      <h2>{welcome ? T.welcomeTitle : T.late(late.length)}</h2>
      {welcome && <p className="muted small">{T.cameDue(cameDue)}</p>}
      <div className="form-actions">
        <button type="button" className="button-primary" onClick={() => setCatching(true)}>
          {strings.catchUp.title}
        </button>
        <button type="button" className="button-soft" onClick={dismiss}>
          {T.showAll}
        </button>
      </div>
    </Card>
  ) : null;

  // Held here, not in the card: the card goes as soon as the tasks leave the list.
  const sheet = catching && (
    <CatchUpSheet
      tasks={late}
      seen={seen}
      sub={cameDue && cameDue === late.length ? strings.catchUp.cameDue(cameDue) : strings.catchUp.late(late.length)}
      onClose={() => setCatching(false)}
      onSaved={dismiss}
    />
  );
  return { away, folded, foldedLabel: away ? T.pausedFold : strings.today.todo, card, sheet };
}
