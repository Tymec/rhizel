import { type ActivityEntry, type CareKind, todayIn } from "@rhizel/shared";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { useActivityEntry, useActivityGroup } from "../api/activityQueries";
import { useSettings } from "../api/careQueries";
import { strings } from "../strings";
import { changeLines, entryLine, entryWhat, reasonText, saidReason, targetPath } from "./activityWords";
import { kindLabel, shortDay } from "./care/careWords";
import { describeDay } from "./DateField";
import { Badge } from "./kit";
import { UndoSheet } from "./undo/UndoSheet";
import { type Undone, undoneState, undoOffer } from "./undo/undoState";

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
    ...(typeof d.notes_moved === "number" ? [T.movedNotes(d.notes_moved)] : []),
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
export function ActivityEntryView({
  entry: picked,
  onPick,
}: {
  entry: ActivityEntry;
  onPick?: (e: ActivityEntry) => void;
}) {
  // Read again, so an undo shows here without closing the details.
  const entry = useActivityEntry(picked.id).data ?? picked;
  const [undoing, setUndoing] = useState<{ id: string; all: boolean } | null>(null);
  const group = useActivityGroup(entry.group_id);
  const tz = useSettings().data?.timezone;
  const others = (group.data ?? []).filter((x) => x.id !== entry.id);
  const why = reasonText(entry.reason);
  const lines = [...changeLines(entry.data as Record<string, unknown>, entry.action), ...facts(entry, tz)];
  const path = targetPath(entry.target, entry.place_id);
  // A stand-in needs the whole group, so nothing is offered for it until the group is here.
  const offer = undoOffer(entry, group.data ?? []);
  const undone = undoneState(entry, group.data ?? []);
  // The button that opened the check goes away with the undo, so the keyboard stays here, not on the page behind.
  const root = useRef<HTMLDivElement>(null);
  const undid = useRef(false);
  useEffect(() => {
    if (undoing || !undid.current) return;
    undid.current = false;
    root.current?.focus();
  }, [undoing]);
  const who = entry.actor.type === "user" ? T.who.user : entry.actor.label;
  return (
    <div ref={root} className="activity-entry" tabIndex={-1}>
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
      {undone && <UndoneBlock undone={undone} tz={tz} onPick={onPick} />}
      {entry.undoes && (
        <section className="activity-block">
          <h3 className="field-label">{T.undo.undoes}</h3>
          <LinkedEntry id={entry.undoes.id} onPick={onPick} />
        </section>
      )}
      {others.length > 0 && (
        <section className="activity-block">
          <h3 className="field-label">{entry.actor.type === "automation" ? T.causedBy : T.alsoDone}</h3>
          <div className="activity-group">
            {others.map((o) => (
              <button key={o.id} type="button" className="activity-group-row" onClick={() => onPick?.(o)}>
                <span className="ellipsis">{entryLine(o)}</span>
                {o.undone && <Badge tone="plain">{o.undone.partly ? T.undo.partly : T.undo.badge}</Badge>}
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
      {offer && "why" in offer && <p className="muted small">{offer.why}</p>}
      {offer && "id" in offer && (
        <div className="activity-undo">
          {offer.one && (
            <button type="button" className="button-outline" onClick={() => setUndoing({ id: offer.id, all: false })}>
              {T.undo.one}
            </button>
          )}
          {offer.all !== null && (
            <button type="button" className="button-outline" onClick={() => setUndoing({ id: offer.id, all: true })}>
              {T.undo.all(offer.all)}
            </button>
          )}
        </div>
      )}
      {undoing && (
        <UndoSheet
          {...undoing}
          sub={
            undoing.all
              ? `${who} · ${dayTime(entry.time, tz).text}`
              : [entry.target?.label, entryWhat(entry)].filter(Boolean).join(" · ")
          }
          onDone={() => {
            undid.current = true;
          }}
          onClose={() => setUndoing(null)}
        />
      )}
    </div>
  );
}

/** "Today 14:20", or the weekday and date for an older day. */
function dayTime(iso: string, tz?: string) {
  const day = describeDay(todayIn(tz, new Date(iso)), todayIn(tz));
  const named = day.main === strings.dates.today || day.main === strings.dates.yesterday;
  const time = new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: tz });
  return { named, text: `${named ? day.main : `${day.side} ${day.main}`} ${time}` };
}

/** "Undone today 14:20 by You", with the entry that did it. */
function UndoneBlock({ undone, tz, onPick }: { undone: Undone; tz?: string; onPick?: (e: ActivityEntry) => void }) {
  const { info, partly } = undone;
  const at = dayTime(info.time, tz);
  const when = at.named ? at.text.toLowerCase() : at.text;
  return (
    <section className="activity-block">
      <p className="activity-note">{T.undo.by(partly, when, T.actor(info.actor.type, info.actor.label))}</p>
      <LinkedEntry id={info.entry_id} onPick={onPick} />
    </section>
  );
}

/** The other end of an undo, as a row that opens it. */
function LinkedEntry({ id, onPick }: { id: string; onPick?: (e: ActivityEntry) => void }) {
  const linked = useActivityEntry(id).data;
  if (!linked) return null;
  return (
    <button type="button" className="activity-group-row" onClick={() => onPick?.(linked)}>
      <span className="ellipsis">{entryLine(linked)}</span>
    </button>
  );
}
