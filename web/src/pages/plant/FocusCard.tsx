import { daysBetween } from "@rhizel/shared";
import { type Scope, useCareStatus } from "../../api/careQueries";
import { CARE_ICON, kindLabel, useToday } from "../../components/care/careWords";
import { Icon } from "../../components/icons";
import { Card, Row } from "../../components/kit";
import { strings } from "../../strings";
import { type FocusItem, focusOf } from "./focus";

type Log = (t: { scope: Scope; place: string; kind: FocusItem["k"]["kind"]; text?: string | null }) => void;

const S = strings.plantFocus;
const doneLabel = (kind: string) => S.doneLabel[kind] ?? S.doneFallback;

/** What the plant needs now: one sentence and one button, or "Nothing needed". Left out when it has no reminders. */
export function FocusCard({ scope, log, inline }: { scope: Scope; log: Log; inline?: boolean }) {
  const status = useCareStatus(scope);
  const today = useToday();
  const { focus, nothing } = focusOf(status.data ?? [], today);
  const cls = ["kit-card", "plant-focus", inline && "plant-focus-inline"].filter(Boolean).join(" ");
  if (focus) {
    const { k } = focus;
    const label = kindLabel(k.kind, k.text);
    const late = daysBetween(k.due!, today);
    return (
      <section className={cls} aria-label={S.focusLabel}>
        <div className="plant-focus-text">
          <b>{late > 0 ? S.late(label, late) : S.due(label)}</b>
          {k.last_done && (
            <span className="muted small">{S.lastDone(daysBetween(k.last_done, today), S.doneLabel[k.kind])}</span>
          )}
        </div>
        <button
          type="button"
          className="button-primary"
          onClick={() => log({ scope: focus.scope, place: focus.scope.name, kind: k.kind, text: k.text })}
        >
          {doneLabel(k.kind)}
        </button>
      </section>
    );
  }
  if (!nothing) return null;
  return (
    <section className={cls} aria-label={S.focusLabel}>
      <div className="plant-focus-text">
        <b>{S.nothing(kindLabel(nothing.k.kind, nothing.k.text), daysBetween(today, nothing.k.due!))}</b>
      </div>
    </section>
  );
}

/** The next few reminders after the focus one; a row logs it. Hidden when there are none. */
export function ComingUp({ scope, log }: { scope: Scope; log: Log }) {
  const status = useCareStatus(scope);
  const today = useToday();
  const { upcoming: all, nothing } = focusOf(status.data ?? [], today);
  // The "Nothing needed · water in 3 days" line already names the soonest one.
  const upcoming = all.filter((u) => u !== nothing);
  if (!upcoming.length) return null;
  return (
    <section className="stack-tight" aria-label={S.comingUp}>
      <div className="section-h">
        <h2>{S.comingUp}</h2>
      </div>
      <Card>
        {upcoming.map(({ scope: sc, k }) => {
          const days = daysBetween(today, k.due!);
          return (
            <Row
              key={`${sc.id}:${k.rule_id ?? k.kind}`}
              lead={<Icon name={CARE_ICON[k.kind]} size={20} />}
              title={kindLabel(k.kind, k.text)}
              sub={days <= 0 ? S.dueNow : S.inDays(days)}
              chevron
              onClick={() => log({ scope: sc, place: sc.name, kind: k.kind, text: k.text })}
            />
          );
        })}
      </Card>
    </section>
  );
}
