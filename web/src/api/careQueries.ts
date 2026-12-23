import type {
  CareKind,
  CareScopeRef,
  CareSummary,
  CatchUpResult,
  DoneInput,
  HeaterWarms,
  LatestReadings,
  Logged,
  MaintenanceEntry,
  MaintenanceInput,
  NotWatchedView,
  PenMismatchHint,
  Range,
  ReadingInput,
  RuleInput,
  RulePatch,
  RuleView,
  ScopeCareView,
  Settings,
  SystemTargetView,
  TaskView,
  TimelineEvent,
} from "@rhizel/shared";
import { CARE_KIND_WORDS, measuredText } from "@rhizel/shared";
import { type QueryClient, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { remove as removeQueued } from "../offline/outbox";
import { isQueued, type Queued, sendOrQueue } from "../offline/queue";
import { idle, syncedAnswer } from "../offline/sender";
import { strings } from "../strings";
import { apiFetch, serverNow, toServerTime } from "./client";
import { invalidateMoney } from "./costQueries";
import { liveFallback } from "./liveEvents";
import { invalidateUses, keys } from "./queries";

export type { CareSummary, LatestReadings, Logged };
export type ScopeCare = ScopeCareView;
export type CareEntry = MaintenanceEntry;
export type Rule = RuleView;
export type Scope = CareScopeRef;

const q = (s: Scope) => `scope_type=${s.type}&scope_id=${s.id}`;
const careKeys = {
  status: (s: Scope) => ["care", "status", s.type, s.id] as const,
  latest: (s: Scope) => ["care", "latest", s.type, s.id] as const,
  log: (s: Scope, kind?: CareKind) => ["care", "log", s.type, s.id, kind ?? "all"] as const,
  rules: (s: Scope) => ["care", "rules", s.type, s.id] as const,
  summary: ["care", "summary"] as const,
  tasks: (days: number) => ["tasks", days] as const,
};

/**
 * Everything a care change can touch: statuses, tasks, summaries, the timelines of plants, systems and vessels, the
 * dose prefill (it follows the last log), and the shelf and uses (a log can carry what was used).
 */
export function invalidateCare(qc: QueryClient, { tasks = true } = {}) {
  for (const k of ["care", ...(tasks ? ["tasks"] : []), "plants", "systems", "vessels", "equipment", "dose", "welcome"])
    void qc.invalidateQueries({ queryKey: [k] });
  invalidateUses(qc);
}

export const useCareStatus = (s: Scope) =>
  useQuery({ queryKey: careKeys.status(s), queryFn: () => apiFetch<ScopeCare[]>(`/api/care/status?${q(s)}`) });
export const useLatestReadings = (s: Scope, enabled = true) =>
  useQuery({
    queryKey: careKeys.latest(s),
    queryFn: () => apiFetch<LatestReadings>(`/api/readings/latest?${q(s)}`),
    enabled,
    // A system's card shows its nodes' values too (M2): kept fresh while it's open.
    ...(s.type === "system" && { refetchInterval: liveFallback, refetchOnWindowFocus: true }),
  });
export const useCareLog = (s: Scope, kind?: CareKind, enabled = true) =>
  useQuery({
    queryKey: careKeys.log(s, kind),
    queryFn: () => apiFetch<CareEntry[]>(`/api/maintenance?${q(s)}${kind ? `&kind=${kind}` : ""}`),
    enabled,
  });
export const useRules = (s: Scope) =>
  useQuery({ queryKey: careKeys.rules(s), queryFn: () => apiFetch<Rule[]>(`/api/care/rules?${q(s)}`) });
export const useScopeTimeline = (s: { type: "system" | "vessel"; id: string }) =>
  useQuery({
    queryKey: [s.type === "system" ? "systems" : "vessels", "one", s.id, "timeline"],
    queryFn: () => apiFetch<TimelineEvent[]>(`/api/${s.type}s/${s.id}/timeline`),
  });
export const targetsKey = (id: string) => ["systems", "one", id, "targets"] as const;
/** The system's targets per metric (M5a); `ranges` gives pH, EC and water as [min, max] for the readings card. */
export const useTargetList = (id: string, enabled = true) =>
  useQuery({
    queryKey: targetsKey(id),
    queryFn: () => apiFetch<SystemTargetView[]>(`/api/systems/${id}/targets`),
    enabled,
  });
const targetRanges = (list: SystemTargetView[]): { ph?: Range; ec?: Range; water_c?: Range } =>
  Object.fromEntries(
    list
      .filter((x) => ["ph", "ec", "water_c"].includes(x.metric))
      .filter((x) => x.limits.min !== undefined && x.limits.max !== undefined)
      .map((x) => [x.metric, [x.limits.min, x.limits.max] as Range]),
  );
export const useSystemTargets = (id: string, enabled = true) =>
  useQuery({
    queryKey: targetsKey(id),
    queryFn: () => apiFetch<SystemTargetView[]>(`/api/systems/${id}/targets`),
    select: targetRanges,
    enabled,
  });
export const useCareSummary = () =>
  useQuery({ queryKey: careKeys.summary, queryFn: () => apiFetch<CareSummary>("/api/care/summary") });
export const useTasks = (days = 2, enabled = true) =>
  useQuery({ queryKey: careKeys.tasks(days), queryFn: () => apiFetch<TaskView[]>(`/api/tasks?days=${days}`), enabled });
export const useSettings = (enabled = true) =>
  useQuery({ queryKey: ["settings"], queryFn: () => apiFetch<Settings>("/api/settings"), enabled });
/** A settings change: any settings, and any of the extras. */
export type SettingsChange = Partial<Omit<Settings, "extras">> & { extras?: Partial<Settings["extras"]> };
export const usePatchSettings = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (patch: SettingsChange) => apiFetch<Settings>("/api/settings", { method: "PATCH", json: patch }),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["settings"] });
      invalidateCare(qc);
      // The currency and kWh price shape every money line (formatted on the server).
      invalidateMoney(qc);
    },
  });
};

function useCareChange<I, O>(fn: (input: I) => Promise<O>) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, onSettled: () => invalidateCare(qc) });
}

const nowIso = () => serverNow().toISOString();

/** The timeline a care scope's entries show on. */
const timelineKey = (type: string, id: string) =>
  type === "plant"
    ? [...keys.plant(id), "timeline"]
    : [type === "system" ? "systems" : type === "equipment" ? "equipment" : "vessels", "one", id, "timeline"];

const careLabel = (kind: CareKind, data?: Record<string, unknown>) =>
  [CARE_KIND_WORDS[kind], typeof data?.litres === "number" ? `${data.litres} L` : null].filter(Boolean).join(" · ");
const readingLabel = (r: { ph?: number; ec?: number; water_c?: number }) =>
  [
    "Reading",
    [
      r.ph !== undefined && `pH ${measuredText("ph", r.ph)}`,
      r.ec !== undefined && `EC ${measuredText("ec", r.ec)}`,
      r.water_c !== undefined && `${measuredText("water_c", r.water_c)} °C`,
    ]
      .filter(Boolean)
      .join(", "),
  ].join(" · ");

/** Logs care now, or queues it offline (design: offline queue). */
export const useLogCare = () =>
  useCareChange(async (input: MaintenanceInput) => {
    const body = { ...input, at: input.at ?? nowIso() };
    return sendOrQueue<Logged>({
      path: "/api/maintenance",
      body,
      label: careLabel(input.kind, input.data),
      // While it waits it shows on its timeline, marked "waiting to sync" (offline/reapply).
      placeholder: {
        key: timelineKey(input.scope_type, input.scope_id),
        event: {
          id: "",
          time: body.at,
          kind: "maintenance",
          data: { kind: input.kind, ...(input.data ?? {}), note: input.note ?? null },
        },
      },
    });
  });
export const useLogReading = () =>
  useCareChange(async (input: ReadingInput) => {
    const body = { ...input, at: input.at ?? nowIso() };
    return sendOrQueue<{ entry_id: string; time: string; scope: Scope; pen_mismatch?: PenMismatchHint[] }>({
      path: "/api/readings",
      body,
      label: readingLabel(input),
      placeholder: {
        key: timelineKey(input.scope_type, input.scope_id),
        event: {
          id: "",
          time: body.at,
          kind: "reading",
          data: { ph: input.ph, ec: input.ec, water_c: input.water_c, note: input.note ?? null },
        },
      },
    });
  });
export const usePatchRule = () =>
  useCareChange(({ id, patch }: { id: string; patch: RulePatch }) =>
    apiFetch<Rule>(`/api/care/rules/${id}`, { method: "PATCH", json: patch }),
  );
export const useCreateRule = () =>
  useCareChange((input: RuleInput) => apiFetch<Rule>("/api/care/rules", { method: "POST", json: input }));
export const useDeleteRule = () =>
  useCareChange((id: string) => apiFetch<void>(`/api/care/rules/${id}`, { method: "DELETE" }));

/** Tasks taken off the lists by an action that's waiting in the queue, so an Undo can put them back. */
const queuedTasks = new Map<string, TaskView>();

/** Returns tasks to every task list they are missing from. */
function putBack(qc: QueryClient, tasks: TaskView[]) {
  for (const [key, list] of qc.getQueriesData<TaskView[]>({ queryKey: ["tasks"] })) {
    const missing = list && tasks.filter((t) => !list.some((x) => x.id === t.id));
    if (missing?.length)
      qc.setQueryData(
        key,
        [...list!, ...missing].sort((x, y) => x.due.localeCompare(y.due)),
      );
  }
}

/** Undo for a care save: deletes the log entry or reading it made, or takes a queued one out of the queue. */
export function useUndoCare() {
  const qc = useQueryClient();
  return async (ref: { maintenance_id?: string; reading_entry_id?: string; id?: string } | Queued) => {
    if (isQueued(ref)) {
      const was = await removeQueued(ref.queued_id);
      // Already on its way or there: wait for the sync, then delete what it made on the server.
      if (!was || was.state === "sending") {
        await idle();
        const answer = syncedAnswer(ref.queued_id);
        if (!answer) {
          if (was) return; // it didn't go out after all
          throw new Error(strings.offline.undoTooLate);
        }
        const body = (answer.body ?? {}) as {
          id?: string;
          maintenance_id?: string;
          entry_id?: string;
          reading_entry_id?: string;
        };
        const maintenance = answer.path === "/api/maintenance" ? body.id : body.maintenance_id;
        const reading = answer.path === "/api/readings" ? body.entry_id : body.reading_entry_id;
        const note = answer.path.endsWith("/journal") ? body.id : undefined;
        if (maintenance) await apiFetch<void>(`/api/maintenance/${maintenance}`, { method: "DELETE" });
        else if (reading) await apiFetch<void>(`/api/readings/${reading}`, { method: "DELETE" });
        else if (note) await apiFetch<void>(`${answer.path}/${note}`, { method: "DELETE" });
        else throw new Error(strings.offline.undoTooLate);
        invalidateCare(qc);
        void qc.invalidateQueries({ queryKey: ["plants"] });
        if (note) void qc.invalidateQueries({ queryKey: ["batches"] });
        return;
      }
      const t = queuedTasks.get(ref.queued_id);
      queuedTasks.delete(ref.queued_id);
      if (t) putBack(qc, [t]);
      for (const [key, list] of qc.getQueriesData<TimelineEvent[]>({ queryKey: [] }))
        if (Array.isArray(list) && list.some((e) => (e as TimelineEvent)?.id === `queued:${ref.queued_id}`))
          qc.setQueryData(
            key,
            list.filter((e) => (e as TimelineEvent).id !== `queued:${ref.queued_id}`),
          );
      return;
    }
    if (ref.maintenance_id) await apiFetch<void>(`/api/maintenance/${ref.maintenance_id}`, { method: "DELETE" });
    if (ref.reading_entry_id) await apiFetch<void>(`/api/readings/${ref.reading_entry_id}`, { method: "DELETE" });
    invalidateCare(qc);
  };
}

const TASK_ACTION = ["task-action"] as const;
/** Per action: when its task list was loaded (set in onMutate, read in mutationFn). */
const seenAt = new WeakMap<object, number>();
type TaskAction = { task: TaskView } & (
  | { action: "done"; body: DoneInput }
  | { action: "snooze"; days: number }
  | { action: "skip" }
);

/** Done / snooze / skip. Optimistic: the task leaves every task list at once and comes back if the server refuses. */
/** What a done task made; "Take off heat" also says what each heater it came off warms now. */
type TaskDone = { maintenance_id?: string; reading_entry_id?: string; warms?: HeaterWarms[] };

export function useTaskAction() {
  const qc = useQueryClient();
  return useMutation({
    mutationKey: TASK_ACTION,
    mutationFn: async (a: TaskAction): Promise<TaskDone | Queued> => {
      // Task ids are "rule:<uuid>" or a uuid: URL-safe as they are.
      const path = `/api/tasks/${a.task.id}`;
      const seen = seenAt.get(a) ?? 0;
      const stamp = { at: nowIso(), ...(seen ? { seen_at: toServerTime(seen).toISOString() } : {}) };
      const what = `${a.task.text || CARE_KIND_WORDS[a.task.kind]} · ${a.task.scope.name}`;
      const task = {
        kind: a.task.kind,
        scope_type: a.task.scope.type,
        scope_id: a.task.scope.id,
        ...(a.task.text ? { note: a.task.text } : {}),
      };
      const send =
        a.action === "done"
          ? { path: `${path}/done`, body: { ...a.body, ...stamp, at: a.body.at ?? stamp.at }, label: what }
          : a.action === "snooze"
            ? { path: `${path}/snooze`, body: { days: a.days, ...stamp }, label: `${what} · snoozed ${a.days} d` }
            : { path: `${path}/skip`, body: stamp, label: `${what} · skipped` };
      const r = await sendOrQueue<TaskDone | undefined>({
        ...send,
        task,
        hides: a.task.id,
      });
      if (isQueued(r)) {
        queuedTasks.set(r.queued_id, a.task);
        return r;
      }
      return r ?? {};
    },
    onMutate: async (a) => {
      // When the phone last loaded this task as open, read before the lists change below: a task done since
      // isn't done again (offline queue).
      seenAt.set(
        a,
        Math.max(
          0,
          ...qc
            .getQueryCache()
            .findAll({ queryKey: ["tasks"] })
            .filter((q) => (q.state.data as TaskView[] | undefined)?.some((t) => t.id === a.task.id))
            .map((q) => q.state.dataUpdatedAt),
        ),
      );
      await qc.cancelQueries({ queryKey: ["tasks"] });
      const had = new Set<string>();
      for (const [key, list] of qc.getQueriesData<TaskView[]>({ queryKey: ["tasks"] })) {
        if (!list?.some((t) => t.id === a.task.id)) continue;
        had.add(JSON.stringify(key));
        qc.setQueryData(
          key,
          list.filter((t) => t.id !== a.task.id),
        );
      }
      return { had };
    },
    // Only the refused task comes back; others still on their way out stay hidden.
    onError: (_e, a, ctx) => {
      for (const [key, list] of qc.getQueriesData<TaskView[]>({ queryKey: ["tasks"] })) {
        if (!list || !ctx?.had.has(JSON.stringify(key)) || list.some((t) => t.id === a.task.id)) continue;
        qc.setQueryData(
          key,
          [...list, a.task].sort((x, y) => x.due.localeCompare(y.due)),
        );
      }
    },
    // Task lists refetch once the last of several quick taps is answered, so an earlier answer can't bring back
    // a task the server hasn't finished yet (no flicker).
    onSettled: () => invalidateCare(qc, { tasks: qc.isMutating({ mutationKey: TASK_ACTION }) <= 1 }),
  });
}

/** Pots with a living plant whose node isn't watching and that have no schedule to fall back on (Today's quiet line). */
export const useNotWatched = () =>
  useQuery({
    queryKey: ["care", "not-watched"],
    queryFn: () => apiFetch<NotWatchedView[]>("/api/care/not-watched"),
    refetchInterval: liveFallback,
  });

/** Tasks of catch-ups waiting in the queue, so an Undo can put them back. */
const queuedCatchUps = new Map<string, TaskView[]>();

/** Catch up: skips the given late tasks in one go, or queues it offline. `seen`: when their list was loaded. */
export function useCatchUp() {
  const qc = useQueryClient();
  return useMutation({
    mutationKey: TASK_ACTION,
    mutationFn: async ({ tasks, seen }: { tasks: TaskView[]; seen: number }): Promise<CatchUpResult | Queued> => {
      const skip = tasks.map((t) => t.id);
      const r = await sendOrQueue<CatchUpResult>({
        path: "/api/tasks/catch-up",
        body: { skip, at: nowIso(), ...(seen ? { seen_at: toServerTime(seen).toISOString() } : {}) },
        label: strings.catchUp.queued(skip.length),
        hides: skip,
      });
      if (isQueued(r)) queuedCatchUps.set(r.queued_id, tasks);
      return r;
    },
    onMutate: async ({ tasks }) => {
      await qc.cancelQueries({ queryKey: ["tasks"] });
      const ids = new Set(tasks.map((t) => t.id));
      for (const [key, list] of qc.getQueriesData<TaskView[]>({ queryKey: ["tasks"] }))
        if (list?.some((t) => ids.has(t.id)))
          qc.setQueryData(
            key,
            list.filter((t) => !ids.has(t.id)),
          );
    },
    onError: (_e, { tasks }) => putBack(qc, tasks),
    onSettled: () => invalidateCare(qc, { tasks: qc.isMutating({ mutationKey: TASK_ACTION }) <= 1 }),
  });
}

/** The toast's Undo after a catch-up. */
export function useUndoCatchUp() {
  const qc = useQueryClient();
  const undo = async (groupId: string) => {
    await apiFetch<unknown>(`/api/tasks/catch-up/${groupId}/undo`, { method: "POST", json: {} });
    invalidateCare(qc);
  };
  return async (ref: CatchUpResult | Queued) => {
    if (!isQueued(ref)) return undo(ref.group_id);
    const was = await removeQueued(ref.queued_id);
    // Already on its way or there: wait for the sync, then undo what it did on the server.
    if (!was || was.state === "sending") {
      await idle();
      const answer = syncedAnswer(ref.queued_id);
      if (answer) return undo((answer.body as CatchUpResult).group_id);
      if (was) return; // it didn't go out after all
      throw new Error(strings.offline.undoTooLate);
    }
    putBack(qc, queuedCatchUps.get(ref.queued_id) ?? []);
    queuedCatchUps.delete(ref.queued_id);
  };
}

/** Away mode: set (or move) the last day away, or end it now. */
export function useAway() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (until: string | null) =>
      until
        ? apiFetch<Settings>("/api/away", { method: "PUT", json: { until } })
        : apiFetch<Settings>("/api/away", { method: "DELETE" }),
    onSuccess: (s) => qc.setQueryData(["settings"], s),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["settings"] });
      invalidateCare(qc);
    },
  });
}
