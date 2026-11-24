import type { ActivityEntry } from "@hydrocore/shared";
import { Link } from "react-router";
import { useActivityGroup } from "../api/activityQueries";
import { strings } from "../strings";
import { changeLines, entryLine, reasonText, targetPath } from "./activityWords";

const T = strings.activity;

/** Plain facts from `data` worth showing besides the changes (leak test, journal text, …). */
function facts(e: ActivityEntry): string[] {
  const d = e.data as Record<string, unknown>;
  const out: string[] = [];
  if (typeof d.text === "string" && e.action.startsWith("journal.")) out.push(`“${d.text}”`);
  if (e.action === "system.leak_test") {
    if (typeof d.passed_at === "string")
      out.push(
        `Passed at ${new Date(d.passed_at).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}`,
      );
    out.push(`Own water alarm: ${d.own_alarm ? "yes" : "no"}`);
    if (typeof d.confirmed === "string") out.push(String(d.confirmed));
  }
  if (e.action === "plant.move" || e.action === "plant.end") {
    const from = (d.from as { label?: string } | null)?.label;
    if (from) out.push(`From ${from}`);
  }
  if (typeof d.reason === "string" && d.reason) out.push(d.reason);
  if (typeof d.note === "string" && d.note) out.push(d.note);
  return out;
}

/** One entry's details: who, why (automations), the change, what else happened with it, and a link to the thing. */
export function ActivityEntryView({ entry, onPick }: { entry: ActivityEntry; onPick?: (e: ActivityEntry) => void }) {
  const group = useActivityGroup(entry.group_id);
  const others = (group.data ?? []).filter((x) => x.id !== entry.id);
  const why = reasonText(entry.reason);
  const lines = [...changeLines(entry.data as Record<string, unknown>), ...facts(entry)];
  const path = targetPath(entry.target);
  return (
    <div className="activity-entry">
      <dl className="activity-facts">
        <div>
          <dt>{T.whoLabel}</dt>
          <dd>{T.actor(entry.actor.type, entry.actor.label)}</dd>
        </div>
      </dl>
      {why && (
        <section className="activity-block">
          <h3 className="field-label">{T.whyLabel}</h3>
          <div className="activity-note">{why}</div>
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
          {T.open(entry.target.label)}
        </Link>
      )}
    </div>
  );
}
