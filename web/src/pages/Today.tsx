import { daysBetween, dueText, type TaskView, todayIn } from "@rhizel/shared";
import { useQueryClient } from "@tanstack/react-query";
import { type CSSProperties, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { useNotWatched, useSettings, useTaskAction, useTasks, useUndoCare } from "../api/careQueries";
import { invalidateHeat, readTrayHeat } from "../api/heatQueries";
import { useUnseenAlerts } from "../api/sensorQueries";
import { useWelcome } from "../api/startQueries";
import { PhoneSafetyLink } from "../components/BottomNav";
import { useAwayToday } from "../components/care/AwayCards";
import { CareSheet } from "../components/care/CareSheet";
import { CARE_ICON, isOneTap, kindLabel, notWatchingWhy, trayWords } from "../components/care/careWords";
import { UpkeepLogSheet } from "../components/care/UpkeepLogSheet";
import { Fold } from "../components/Fold";
import { useOpenUsage } from "../components/gear/UsageHost";
import { useOffersUsage } from "../components/gear/UsageSection";
import { Icon } from "../components/icons";
import { Badge, Card, EmptyState, useStoredChoice } from "../components/kit";
import { MoreButton } from "../components/MoreButton";
import { RestoreHint } from "../components/RestoreHint";
import { errorText, loadErrorText } from "../components/SaveForm";
import { Sheet } from "../components/Sheet";
import { Skeleton } from "../components/Skeleton";
import { SafetyEmergencyBanner } from "../components/safety/SafetyEmergencyBanner";
import { AlertRow } from "../components/sensors/AlertRow";
import { WelcomeCard } from "../components/start/WelcomeCard";
import { useToast } from "../components/Toast";
import { isQueued } from "../offline/queue";
import { strings } from "../strings";
import { useReducedMotion, useWide } from "../useWide";
import { AddPlantSheet } from "./AddPlant";

/** The grouping link needs enough tasks for a grouping to mean something. */
const GROUP_MIN = 6;

/** Equipment saves on one tap only where there is nothing to say: calibrate and clean (check and other open the sheet). */
const oneTap = (t: TaskView) =>
  t.source === "heat" ||
  (t.scope.type === "equipment" ? t.kind === "calibrate" || t.kind === "clean" : isOneTap(t.kind));

/** A pot with one plant is named after the plant; the pot is the secondary text. */
const subject = (t: TaskView) => t.plant ?? t.scope.name;
/** The page of the thing a task is about (a plant task is the plant's own; a pot or jar task is the pot's). */
const SCOPE_PATH = { system: "systems", vessel: "vessels", plant: "plants", equipment: "equipment" } as const;
const scopeTo = (t: TaskView) => `/${SCOPE_PATH[t.scope.type]}/${t.scope.id}`;
/** Where a task is, its names as links: the plant, the pot (unless it repeats the plant's name), tray or equipment, and the room of equipment. */
function Where({ t }: { t: TaskView }) {
  const parts: ReactNode[] = [];
  if (t.plant) parts.push(<PlantLink key="plant" t={t} />);
  if (!t.plant || !namedAfterScope(t)) parts.push(<ScopeLink key="scope" t={t} />);
  if (t.scope.type === "equipment" && t.scope.room) parts.push(t.scope.room);
  return parts.flatMap((p, i) => (i ? [" · ", p] : [p]));
}
const ScopeLink = ({ t }: { t: TaskView }) => <Link to={scopeTo(t)}>{t.scope.name}</Link>;
/** The one plant in a pot. Tasks saved offline by an older version have no plant id: then the name is plain text, or the pot's link. */
const PlantLink = ({ t }: { t: TaskView }) =>
  t.plant_id ? <Link to={`/plants/${t.plant_id}`}>{t.plant}</Link> : namedAfterScope(t) ? <ScopeLink t={t} /> : t.plant;
/** One name says it all: there is no plant, or it is named like its pot. */
const namedAfterScope = (t: TaskView) => !t.plant || t.plant === t.scope.name;
const taskLabel = (t: TaskView) => trayWords(t) ?? kindLabel(t.kind, t.text);
const what = (t: TaskView) => `${taskLabel(t)} · ${subject(t)}`;
const when = (t: TaskView, today: string) =>
  t.late_days > 0
    ? dueText(-t.late_days)
    : t.due === today
      ? strings.today.dueToday
      : dueText(daysBetween(today, t.due));

/** Today (UI design §6.1): what's due, done in one tap with Undo. */
export function Today() {
  const tasks = useTasks(2);
  const settings = useSettings();
  const wide = useWide();
  const [group, setGroup] = useStoredChoice<"time" | "task">("rz-today-group", "time");
  // The logging sheet lives here, not in the row: the row leaves the list as soon as the save starts,
  // and a failed save must keep the sheet open with its values.
  const [logging, setLogging] = useState<TaskView | null>(null);
  const action = useTaskAction();
  const undo = useUndoCare();
  const toast = useToast();
  const tz = settings.data?.timezone;
  const today = todayIn(tz);
  const date = new Intl.DateTimeFormat("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
    ...(tz && { timeZone: tz }),
  }).format(new Date());
  const list = tasks.data ?? [];
  // The guide for a new install (a failed load means no guide). Until the first plant the page is "Welcome".
  const welcomeQuery = useWelcome();
  const welcome = welcomeQuery.data;
  const guide = welcome?.show ? welcome : null;
  const firstRun = !!guide && !guide.first_plant;
  const [adding, setAdding] = useState(false);
  // A notification links to one task: /?task=<id> scrolls to its row and highlights it once.
  const [params, setParams] = useSearchParams();
  const [focus, setFocus] = useState<string | null>(null);
  const linked = params.get("task");
  useEffect(() => {
    if (!linked || !tasks.data) return;
    if (tasks.data.some((t) => t.id === linked)) setFocus(linked);
    setParams(
      (p) => {
        p.delete("task");
        return p;
      },
      { replace: true },
    );
  }, [linked, tasks.data, setParams]);
  const gap = useAwayToday(tasks.data, tasks.dataUpdatedAt, settings.data);
  const hidden = new Set(gap.folded.map((t) => t.id));
  const shown = list.filter((t) => !hidden.has(t.id));
  const todo = shown.filter((t) => t.state === "overdue");
  const soon = shown.filter((t) => t.state !== "overdue");
  const byKind = new Map<string, TaskView[]>();
  for (const t of shown) {
    const k = t.kind === "custom" ? `custom:${t.text ?? ""}` : t.kind;
    byKind.set(k, [...(byKind.get(k) ?? []), t]);
  }

  // Few tasks are always shown by time (the stored choice is kept for when there are more).
  const canGroup = list.length >= GROUP_MIN;
  const grouping = canGroup ? group : "time";
  const groupLink = canGroup && (
    <button
      type="button"
      className="link-button today-group-link"
      onClick={() => setGroup(group === "time" ? "task" : "time")}
    >
      {group === "time" ? strings.today.groupByTask : strings.today.groupByTime}
    </button>
  );

  return (
    <section className="page stack">
      <header className="page-head today-head tab-head">
        <div className="page-head-main">
          <h1>{firstRun ? strings.welcome.title : strings.pages.today}</h1>
          <p className="muted">{firstRun ? strings.welcome.sub : date}</p>
        </div>
        {wide ? (
          groupLink ? (
            <div className="page-head-actions">{groupLink}</div>
          ) : null
        ) : (
          <div className="today-head-actions">
            <PhoneSafetyLink />
            <MoreButton />
          </div>
        )}
      </header>
      <SafetyEmergencyBanner />
      {/* The guide has its own door to bringing back a backup; while it loads the line waits, so it never flashes. */}
      {!welcomeQuery.isPending && !guide && <RestoreHint />}
      {guide && <WelcomeCard welcome={guide} onAddPlant={() => setAdding(true)} />}
      <NeedsALook />
      {gap.card}
      {tasks.error && <p className="form-error">{loadErrorText(tasks.error)}</p>}
      {!tasks.data && !tasks.error && <Skeleton kind="rows" rows={4} />}
      {tasks.data &&
        (list.length === 0 ? (
          guide ? null : (
            <Card pad>
              <EmptyState title={strings.today.allDone}>
                <p className="muted small">{strings.today.nothingSoon}</p>
              </EmptyState>
            </Card>
          )
        ) : grouping === "time" ? (
          shown.length === 0 && hidden.size > 0 ? null : (
            <div className="today-cols">
              {/* Under the welcome guide an empty "To do" would say "All done" to someone who has only just begun. */}
              {(todo.length > 0 || (!guide && !hidden.size)) && (
                <TaskCard
                  title={strings.today.todo}
                  action={wide ? undefined : groupLink}
                  tasks={todo}
                  today={today}
                  onLog={setLogging}
                  focus={focus}
                  empty={<EmptyState title={strings.today.allDone} />}
                />
              )}
              {(soon.length > 0 || !hidden.size) && (
                <TaskCard
                  title={strings.today.comingUp}
                  tasks={soon}
                  today={today}
                  onLog={setLogging}
                  focus={focus}
                  empty={<p className="muted small">{strings.today.nothingSoon}</p>}
                />
              )}
            </div>
          )
        ) : (
          <div className="today-cols">
            {[...byKind.entries()].map(([kind, ts], n) => (
              <TaskCard
                key={kind}
                action={n === 0 && !wide ? groupLink : undefined}
                title={kindLabel(ts[0]!.kind, ts[0]!.text)}
                tasks={ts}
                today={today}
                onLog={setLogging}
                focus={focus}
                byTask
              />
            ))}
          </div>
        ))}
      {gap.folded.length > 0 && (
        <Fold
          label={gap.foldedLabel}
          meta={strings.away.taskCount(gap.folded.length)}
          className="fold-flat"
          open={gap.folded.some((t) => t.id === focus) || undefined}
        >
          <Card>
            {gap.folded.map((t, i) => (
              <TaskRow
                key={t.id}
                t={t}
                today={today}
                byTask={false}
                i={i}
                onLog={setLogging}
                focused={t.id === focus}
              />
            ))}
          </Card>
        </Fold>
      )}
      {gap.sheet}
      {tasks.data && <NotWatchedLines />}
      <AddPlantSheet open={adding} onClose={() => setAdding(false)} />
      {logging?.scope.type === "equipment" && (
        <UpkeepLogSheet
          open
          task
          equipment={{ id: logging.scope.id, name: logging.scope.name }}
          kind={logging.kind}
          text={logging.text}
          onClose={() => setLogging(null)}
          onSubmit={(v) =>
            action
              .mutateAsync({
                task: logging,
                action: "done",
                body: {
                  ...(v.data ? { data: v.data } : {}),
                  ...(v.at ? { at: v.at } : {}),
                  ...(v.uses ? { uses: v.uses } : {}),
                },
              })
              .then((r) => toast.show(what(logging), () => undo(r)))
          }
        />
      )}
      {logging && logging.scope.type !== "equipment" && (
        <CareSheet
          open
          scope={{ type: logging.scope.type, id: logging.scope.id }}
          kind={logging.kind}
          place={subject(logging)}
          text={logging.text}
          prefill={logging.litres === null ? undefined : { litres: logging.litres }}
          onClose={() => setLogging(null)}
          onSubmit={(v) =>
            action
              .mutateAsync({ task: logging, action: "done", body: v })
              .then((r) => toast.show(what(logging), () => undo(r)))
          }
        />
      )}
    </section>
  );
}

function TaskCard({
  title,
  tasks,
  today,
  onLog,
  empty,
  action,
  byTask = false,
  focus = null,
}: {
  title: string;
  tasks: TaskView[];
  today: string;
  onLog: (t: TaskView) => void;
  empty?: React.ReactNode;
  /** A quiet link at the end of the section head. */
  action?: React.ReactNode;
  byTask?: boolean;
  focus?: string | null;
}) {
  return (
    <section className="stack-tight" aria-label={title}>
      <div className="section-h">
        <h2>{title}</h2>
        {tasks.length > 0 && <span className="section-count">{tasks.length}</span>}
        {action}
      </div>
      {tasks.length === 0 ? (
        <Card pad>{empty}</Card>
      ) : (
        <Card className="stagger">
          {tasks.map((t, i) => (
            <TaskRow key={t.id} t={t} today={today} byTask={byTask} i={i} onLog={onLog} focused={t.id === focus} />
          ))}
        </Card>
      )}
    </section>
  );
}

function TaskRow({
  t,
  today,
  byTask,
  i,
  onLog,
  focused,
}: {
  t: TaskView;
  today: string;
  byTask: boolean;
  i: number;
  onLog: (t: TaskView) => void;
  focused: boolean;
}) {
  const action = useTaskAction();
  const undo = useUndoCare();
  const toast = useToast();
  const openUsage = useOpenUsage();
  const offersUsage = useOffersUsage();
  const reduced = useReducedMotion();
  const [leaving, setLeaving] = useState(false);
  const [menu, setMenu] = useState(false);
  const label = what(t);
  // Done today and back for its next turn: shown as done, not tappable again.
  const doneToday = t.source === "rule" && t.last_done === today && t.due > today;
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (doneToday) setLeaving(false);
  }, [doneToday]);
  useEffect(() => {
    if (focused) ref.current?.scrollIntoView({ block: "center", behavior: reduced ? "auto" : "smooth" });
  }, [focused, reduced]);

  const qc = useQueryClient();
  // "Take off heat": done, then say what the mat warms now. The mats it was on are read before it comes off.
  const takeOff = async () => {
    const before = await readTrayHeat(t.scope.id);
    const r = await action.mutateAsync({ task: t, action: "done", body: {} });
    const after = isQueued(r) ? null : await readTrayHeat(t.scope.id);
    invalidateHeat(qc);
    const mats = (before?.on ?? []).flatMap((was) => {
      const now = after?.heaters.find((h) => h.equipment_id === was.equipment_id);
      return now ? [{ heater: now.name, places: now.places.map((p) => p.name) }] : [];
    });
    toast.show(mats.length ? strings.heat.task.done(mats) : label, async () => {
      await undo(r);
      invalidateHeat(qc);
    });
  };
  const done = () => {
    if (t.source === "heat") return takeOff();
    return action.mutateAsync({ task: t, action: "done", body: {} }).then((r) => {
      const id = isQueued(r) ? undefined : r.maintenance_id;
      // As on the tiles: a one-tap kind with roles offers What you used once it has saved.
      const usage =
        id && offersUsage(t.kind)
          ? {
              label: strings.gear.used.title,
              run: () =>
                openUsage({
                  log: { type: "maintenance" as const, id, kind: t.kind },
                  scope: { type: t.scope.type, id: t.scope.id },
                  place: subject(t),
                  when: strings.gear.used.justNow,
                }),
            }
          : undefined;
      toast.show(label, () => undo(r), usage);
    });
  };
  const check = () => {
    if (leaving || action.isPending || doneToday) return;
    if (t.kind === "reading" || (t.scope.type === "equipment" && !oneTap(t))) return onLog(t); // a reading needs its values, upkeep its sheet
    setLeaving(true);
    // The row slides out, then the task is completed (UI design §6.1).
    setTimeout(
      () =>
        done().catch((err: unknown) => {
          setLeaving(false);
          return toast.show(errorText(err));
        }),
      reduced ? 0 : 200,
    );
  };
  const whenId = useId();
  const later = (a: { action: "snooze"; days: number } | { action: "skip" }) => {
    setMenu(false);
    action.mutate({ task: t, ...a }, { onError: (err) => toast.show(errorText(err)) });
  };

  return (
    <div
      ref={ref}
      className={[
        "task-row",
        leaving && !doneToday && "task-leaving",
        focused && "task-focus",
        doneToday && "task-done",
      ]
        .filter(Boolean)
        .join(" ")}
      style={{ "--i": i } as CSSProperties}
    >
      <button
        type="button"
        className="task-check"
        aria-label={strings.today.done(label)}
        disabled={doneToday}
        onClick={check}
      >
        <Icon name="check" size={18} />
      </button>
      {/* The whole cell taps like a button; the names in it are links above the button, so they open their page instead. */}
      <div className="task-main">
        <button
          type="button"
          className="task-tap"
          aria-label={label}
          aria-describedby={whenId}
          disabled={doneToday}
          onClick={() => (oneTap(t) ? check() : onLog(t))}
        />
        <span className="kit-row-title">
          {!byTask ? taskLabel(t) : t.plant ? <PlantLink t={t} /> : <ScopeLink t={t} />}
        </span>
        {/* Two lines, nothing cut off: the task, then where and when (style guide §4.2). */}
        <span className="kit-row-sub task-sub">
          {(!byTask || !namedAfterScope(t)) && (
            <span className="task-where">{byTask ? <ScopeLink t={t} /> : <Where t={t} />}</span>
          )}
          <span id={whenId} className={t.state === "overdue" ? "task-late" : undefined}>
            {[doneToday ? strings.today.doneToday : null, when(t, today), t.hint].filter(Boolean).join(" · ")}
          </span>
        </span>
        {t.settling && t.kind === "water" && (
          <Badge tone="ok">{strings.settling.taskBadge(t.settling.plant, t.settling.day, t.settling.days)}</Badge>
        )}
      </div>
      <Icon name={CARE_ICON[t.kind]} size={18} />
      <button type="button" className="icon-button" aria-label={strings.today.more} onClick={() => setMenu(true)}>
        <Icon name="more" size={18} />
      </button>
      <Sheet open={menu} title={label} onClose={() => setMenu(false)}>
        <div className="menu-list">
          <button type="button" className="button-soft" onClick={() => later({ action: "snooze", days: 1 })}>
            {strings.today.snooze(1)}
          </button>
          <button type="button" className="button-soft" onClick={() => later({ action: "snooze", days: 3 })}>
            {strings.today.snooze(3)}
          </button>
          <button type="button" className="button-soft" onClick={() => later({ action: "skip" })}>
            {strings.today.skip}
          </button>
        </div>
      </Sheet>
    </div>
  );
}

/** A pot whose node isn't watching and that has no schedule: one quiet line at the foot, never a task or an alert. */
function NotWatchedLines() {
  const pots = useNotWatched().data ?? [];
  if (!pots.length) return null;
  return (
    <div className="stack-tight">
      {pots.map((p) => (
        <p key={p.system_id} className="muted small">
          <Link to={`/systems/${p.system_id}`}>
            {p.room && pots.filter((q) => q.name === p.name).length > 1
              ? strings.today.notWatchedIn(p.name, p.room)
              : p.name}
          </Link>{" "}
          {strings.today.notWatched(notWatchingWhy(p, strings.today.notWatchedSubject))}
        </p>
      ))}
    </div>
  );
}

/** What's wrong now and nobody has seen (M5a design §6): on top, only when there is something. Urgent first. */
function NeedsALook() {
  const list = [...(useUnseenAlerts().data ?? [])].sort(
    (a, b) =>
      Number(b.severity === "critical") - Number(a.severity === "critical") || b.opened_at.localeCompare(a.opened_at),
  );
  if (!list.length) return null;
  const label = strings.alerts.needsLook(list.length);
  return (
    <section className="stack-tight" aria-label={label}>
      <div className="section-h">
        <h2>{strings.alerts.needsLookHeading}</h2>
        <span className="section-count">{list.length}</span>
      </div>
      <div className="kit-card alerts-card">
        <ul className="alert-list">
          {list.map((a) => (
            <AlertRow key={a.id} a={a} />
          ))}
        </ul>
      </div>
    </section>
  );
}
