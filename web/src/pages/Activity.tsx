import { ACTOR_TYPES, type ActivityEntry, type ActivityPage, type ActorType, todayIn } from "@rhizel/shared";
import { type CSSProperties, useMemo, useState } from "react";
import { useSearchParams } from "react-router";
import { type ActivityFilters, useActivity } from "../api/activityQueries";
import { useSettings } from "../api/careQueries";
import { useLocations } from "../api/queries";
import { ActivityEntryView } from "../components/ActivityEntry";
import { entryLine, entryWhat, saidReason } from "../components/activityWords";
import { DateField, describeDay } from "../components/DateField";
import { SelectField } from "../components/fields";
import { Badge, EmptyState, TopBar } from "../components/kit";
import { useMoreBack } from "../components/moreBack";
import { loadErrorText } from "../components/SaveForm";
import { Sheet } from "../components/Sheet";
import { Skeleton } from "../components/Skeleton";
import { plantsUndone, type Undone, undoneState } from "../components/undo/undoState";
import { strings } from "../strings";
import { useWide } from "../useWide";

const T = strings.activity;
const WHO: ("all" | ActorType)[] = ["all", ...ACTOR_TYPES];

const safe = <R,>(fn: () => R, fallback: () => R): R => {
  try {
    return fn();
  } catch {
    return fallback();
  }
};
/** "YYYY-MM-DD" of an instant in the Settings timezone. */
export const localDay = (iso: string, tz?: string) => todayIn(tz, new Date(iso));
const clock = (iso: string, tz?: string) =>
  safe(
    () => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: tz }),
    () => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }),
  );
/** "Today", "Yesterday · Sun 22 Nov", "Sat 21 Nov 2026". */
export function dayHeading(day: string, today: string): string {
  const d = describeDay(day, today);
  if (d.main === strings.dates.today) return d.main;
  if (d.main === strings.dates.yesterday) return `${d.main} · ${d.side}`;
  return `${d.side} ${d.main}`;
}

type Line = { entry: ActivityEntry; text: string; undone: Undone | null };

/**
 * Rows as shown: an import's plants collapse to one "Added N plants" row; plants made by a graduation hide
 * behind the batch's row (both open the group in the details). Uses the server's whole-group counts, so it
 * doesn't matter which pages are loaded.
 */
function lines(entries: ActivityEntry[], groups: ActivityPage["groups"]): Line[] {
  const shown = new Set<string>();
  const out: Line[] = [];
  const mates = new Map<string, ActivityEntry[]>();
  for (const e of entries) if (e.group_id) mates.set(e.group_id, [...(mates.get(e.group_id) ?? []), e]);
  for (const e of entries) {
    const g = e.group_id;
    const counts = g ? groups[g] : undefined;
    const plants = counts?.["plant.create"] ?? 0;
    const other = counts ? Object.keys(counts).some((a) => a !== "plant.create") : false;
    if (g && e.action === "plant.create" && (other || plants > 1)) {
      if (other || shown.has(g)) continue;
      shown.add(g);
      const loaded = mates.get(g)!.filter((x) => x.action === "plant.create");
      // The row's details offer the undo, so open it on a plant that can still be undone.
      const entry = loaded.find((x) => x.undo?.can) ?? e;
      out.push({ entry, text: T.plants(plants), undone: plantsUndone(loaded, plants) });
      continue;
    }
    out.push({ entry: e, text: entryLine(e), undone: undoneState(e, (g && mates.get(g)) || []) });
  }
  return out;
}

export function Activity() {
  const wide = useWide();
  const back = useMoreBack();
  const tz = useSettings().data?.timezone;
  const today = todayIn(tz);
  const rooms = useLocations();
  const [params] = useSearchParams();
  // Settings › Assistants links here already filtered to assistants.
  const [who, setWho] = useState<"all" | ActorType>(() => {
    const t = params.get("actor_type");
    return ACTOR_TYPES.includes(t as ActorType) ? (t as ActorType) : "all";
  });
  const [room, setRoom] = useState("");
  const [upTo, setUpTo] = useState<string | null>(null);
  const [picked, setPicked] = useState<ActivityEntry | null>(null);

  const filters: ActivityFilters = {
    ...(who !== "all" && { actor_type: who }),
    ...(room && { place_id: room }),
    ...(upTo && upTo < today && { until: upTo }),
  };
  const log = useActivity(filters);
  const entries = useMemo(() => log.data?.pages.flatMap((p) => p.entries) ?? [], [log.data]);
  const groups = useMemo(
    () => Object.assign({}, ...(log.data?.pages.map((p) => p.groups) ?? [])) as ActivityPage["groups"],
    [log.data],
  );
  const days = useMemo(() => {
    const out: { day: string; rows: Line[] }[] = [];
    for (const l of lines(entries, groups)) {
      const day = localDay(l.entry.time, tz);
      if (out.at(-1)?.day !== day) out.push({ day, rows: [] });
      out.at(-1)!.rows.push(l);
    }
    return out;
  }, [entries, groups, tz]);
  const filtered = who !== "all" || room !== "" || filters.until !== undefined;

  const list = log.isPending ? (
    <Skeleton kind="rows" rows={6} />
  ) : log.isError ? (
    <p className="form-error" role="alert">
      {loadErrorText(log.error)}
    </p>
  ) : days.length === 0 ? (
    <EmptyState title={filtered ? T.noMatch : T.empty} />
  ) : (
    <div className="activity-days stagger">
      {days.map((d, i) => (
        <section
          key={d.day}
          className="activity-day"
          style={{ "--i": i } as CSSProperties}
          aria-label={dayHeading(d.day, today)}
        >
          <h2 className="step-h">{dayHeading(d.day, today)}</h2>
          <div className="activity-list">
            {d.rows.map(({ entry, text, undone }) => (
              <button
                key={entry.id}
                type="button"
                className={undone ? "activity-row activity-undone" : "activity-row"}
                aria-current={wide && picked?.id === entry.id ? "true" : undefined}
                onClick={() => setPicked(entry)}
              >
                <span className="activity-row-main">
                  <span className="activity-row-what ellipsis">{text}</span>
                  {undone && (
                    <span>
                      <Badge tone="plain">{undone.partly ? T.undo.partly : T.undo.badge}</Badge>
                    </span>
                  )}
                  {saidReason(entry.reason) && <span className="activity-row-why">{saidReason(entry.reason)}</span>}
                  {!wide && <Meta entry={entry} tz={tz} />}
                </span>
                {wide && <Meta entry={entry} tz={tz} />}
              </button>
            ))}
          </div>
        </section>
      ))}
      {log.hasNextPage && (
        <button
          type="button"
          className="button-soft"
          disabled={log.isFetchingNextPage}
          onClick={() => void log.fetchNextPage()}
        >
          {T.showOlder}
        </button>
      )}
    </div>
  );

  const sub = picked
    ? `${picked.target?.label ? `${picked.target.label} · ` : ""}${dayHeading(localDay(picked.time, tz), today)} ${clock(picked.time, tz)}`
    : "";

  return (
    <section className="page stack">
      <TopBar backTo={back.backTo} backLabel={back.backLabel} title={T.title} />
      <header className="page-head">
        <div className="page-head-main">
          <h1>{T.title}</h1>
          <p className="muted">{T.sub}</p>
        </div>
      </header>
      <div className="activity-filters">
        <div className="activity-who" role="group" aria-label={T.filterWho}>
          {WHO.map((w) => (
            <button key={w} type="button" className="chip-button" aria-pressed={who === w} onClick={() => setWho(w)}>
              {w === "all" ? T.who.everyone : T.who[w]}
            </button>
          ))}
        </div>
        <div className="activity-narrow">
          <SelectField label={T.room} value={room} onChange={setRoom}>
            <option value="">{T.allRooms}</option>
            {rooms.data?.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </SelectField>
          <DateField label={T.upTo} value={upTo ?? today} onChange={setUpTo} today={today} />
        </div>
      </div>
      {wide ? (
        <div className="activity-split">
          <div className="activity-split-list">{list}</div>
          <div className="activity-panel-col">
            <h2 className="step-h">{strings.activity.details}</h2>
            <aside className="activity-panel" aria-label={picked ? entryWhat(picked) : T.title}>
              {picked ? (
                <>
                  <h3 className="sheet-title">{entryWhat(picked)}</h3>
                  <p className="sheet-sub">{sub}</p>
                  <ActivityEntryView key={picked.id} entry={picked} onPick={setPicked} />
                </>
              ) : (
                <p className="muted">{T.pick}</p>
              )}
            </aside>
          </div>
        </div>
      ) : (
        list
      )}
      {!wide && (
        <Sheet
          open={picked !== null}
          title={picked ? entryWhat(picked) : ""}
          sub={<span className="activity-sub">{sub}</span>}
          onClose={() => setPicked(null)}
        >
          {picked && <ActivityEntryView key={picked.id} entry={picked} onPick={setPicked} />}
        </Sheet>
      )}
    </section>
  );
}

function Meta({ entry, tz }: { entry: ActivityEntry; tz?: string }) {
  return (
    <span className="activity-meta">
      <span className={`activity-chip activity-chip-${entry.actor.type}`}>
        {entry.actor.type === "user" ? T.who.user : entry.actor.label}
      </span>
      <span className="activity-time">{clock(entry.time, tz)}</span>
    </span>
  );
}
