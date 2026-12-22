import type { ActivityEntry, CareKind } from "@rhizel/shared";
import { Link } from "react-router";
import { useActivityGroup } from "../api/activityQueries";
import { useSettings } from "../api/careQueries";
import { strings } from "../strings";
import { changeLines, entryLine, reasonText, saidReason, targetPath } from "./activityWords";
import { kindLabel, shortDay } from "./care/careWords";

const T = strings.activity;

function formatDateTime(iso: string, tz?: string): string {
  try {
    return new Date(iso).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: tz });
  } catch {
    return new Date(iso).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" });
  }
}

/** Plain facts from `data` worth showing besides the changes (leak test, journal text, …). */
function facts(e: ActivityEntry, tz?: string): string[] {
  const d = e.data as Record<string, unknown>;
  const out: string[] = [];
  if (typeof d.text === "string" && e.action.startsWith("journal.")) out.push(`“${d.text}”`);
  if (e.action === "system.leak_test") {
    if (typeof d.passed_at === "string") out.push(`Passed at ${formatDateTime(d.passed_at, tz)}`);
    out.push(`Own water alarm: ${d.own_alarm ? "yes" : "no"}`);
    if (typeof d.confirmed === "string") out.push(String(d.confirmed));
  }
  if (e.action === "plant.move" || e.action === "plant.end") {
    const from = (d.from as { label?: string } | null)?.label;
    if (from) out.push(`From ${from}`);
  }
  if (e.action === "node.button") out.push(...pressFacts(d));
  if (e.action === "batch.ungraduate") out.push(...putBackFacts(d, tz));
  // Ending a plant: the same text is already under Why.
  if (typeof d.reason === "string" && d.reason && d.reason !== saidReason(e.reason)) out.push(d.reason);
  if (typeof d.note === "string" && d.note) out.push(d.note);
  return out;
}

/** What a press closed and which kinds it left out, beside the node and the time the row already shows. */
function pressFacts(d: Record<string, unknown>): string[] {
  const kinds = Array.isArray(d.kinds) ? (d.kinds as CareKind[]) : [];
  const skipped = Array.isArray(d.skipped) ? (d.skipped as CareKind[]) : [];
  const taskCount = Array.isArray(d.task_ids) ? d.task_ids.length : 0;
  // One closed task names its kind (the entry's closed_kinds; an older entry only has the kinds it logged).
  const closedKinds = Array.isArray(d.closed_kinds) ? (d.closed_kinds as CareKind[]) : kinds;
  const closed =
    taskCount === 1 && closedKinds.length === 1 ? T.press.closed(kindLabel(closedKinds[0]!)) : T.press.closedMany;
  return [...(taskCount > 0 ? [closed] : []), ...skipped.map((k) => T.press.skipped(kindLabel(k)))];
}

type Kept = { kind: CareKind; text?: string | null };

/** What a plant put back in its batch had besides photos: its notes, its own reminders and its finished tasks. */
function putBackFacts(d: Record<string, unknown>, tz?: string): string[] {
  const list = <T,>(k: string) => (Array.isArray(d[k]) ? (d[k] as T[]) : []);
  return [
    ...list<{ time: string; text: string }>("notes").map((n) => T.keptNote(formatDateTime(n.time, tz), n.text)),
    ...list<Kept & { every_days: number | null }>("care_rules").map((r) =>
      T.keptRule(kindLabel(r.kind, r.text), r.every_days),
    ),
    ...list<Kept & { due: string; state: string }>("tasks").map((t) =>
      T.keptTask(kindLabel(t.kind, t.text), shortDay(t.due), t.state === "skipped"),
    ),
  ];
}

/** One entry's details: who, why (automations and assistants), the change, what else happened with it, and a link to the thing. */
export function ActivityEntryView({ entry, onPick }: { entry: ActivityEntry; onPick?: (e: ActivityEntry) => void }) {
  const group = useActivityGroup(entry.group_id);
  const tz = useSettings().data?.timezone;
  const others = (group.data ?? []).filter((x) => x.id !== entry.id);
  const why = reasonText(entry.reason);
  const lines = [...changeLines(entry.data as Record<string, unknown>, entry.action), ...facts(entry, tz)];
  const path = targetPath(entry.target, entry.place_id);
  return (
    <div className="activity-entry">
      <section className="activity-block">
        <h3 className="field-label">{T.whoLabel}</h3>
        <div className="activity-note activity-who-val">
          <span className={`activity-chip activity-chip-${entry.actor.type}`}>
            {T.actor(entry.actor.type, entry.actor.label)}
          </span>
        </div>
      </section>
      {why && (
        <section className="activity-block">
          <h3 className="field-label">{T.whyLabel}</h3>
          <div className="activity-note activity-why">{why}</div>
        </section>
      )}
      {lines.length > 0 && (
        <section className="activity-block">
          <h3 className="field-label">{entry.data.changes ? T.changeLabel : T.whatLabel}</h3>
          <div className="activity-note">
            {lines.map((l) => (
              <p key={l}>{l}</p>
            ))}
          </div>
        </section>
      )}
      {others.length > 0 && (
        <section className="activity-block">
          <h3 className="field-label">{entry.actor.type === "automation" ? T.causedBy : T.alsoDone}</h3>
          <div className="activity-group">
            {others.map((o) => (
              <button key={o.id} type="button" className="activity-group-row" onClick={() => onPick?.(o)}>
                <span className="ellipsis">{entryLine(o)}</span>
                <span className={`activity-chip activity-chip-${o.actor.type}`}>
                  {o.actor.type === "user" ? T.who.user : o.actor.label}
                </span>
              </button>
            ))}
          </div>
        </section>
      )}
      {path && entry.target && (
        <Link className="button-soft activity-open" to={path}>
          {T.open((entry.target.gone && entry.target.moved_to?.label) || entry.target.label)}
        </Link>
      )}
    </div>
  );
}
