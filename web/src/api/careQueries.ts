import type {
  CareKind,
  CareScopeRef,
  CareSummary,
  DoneInput,
  LatestReadings,
  Logged,
  MaintenanceEntry,
  MaintenanceInput,
  Range,
  ReadingInput,
  RuleInput,
  RulePatch,
  RuleView,
  ScopeCareView,
  Settings,
  TaskView,
  TimelineEvent,
} from "@rhizel/shared";
import { CARE_KIND_WORDS } from "@rhizel/shared";
import { type QueryClient, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { remove as removeQueued } from "../offline/outbox";
import { isQueued, type Queued, sendOrQueue } from "../offline/queue";
import { apiFetch } from "./client";
import { keys } from "./queries";

export type { CareSummary, LatestReadings, Logged };
export type ScopeCare = ScopeCareView;
export type CareEntry = MaintenanceEntry;
export type Rule = RuleView;
export type Scope = CareScopeRef;

const q = (s: Scope) => `scope_type=${s.type}&scope_id=${s.id}`;
export const careKeys = {
  status: (s: Scope) => ["care", "status", s.type, s.id] as const,
  latest: (s: Scope) => ["care", "latest", s.type, s.id] as const,
  log: (s: Scope, kind?: CareKind) => ["care", "log", s.type, s.id, kind ?? "all"] as const,
  rules: (s: Scope) => ["care", "rules", s.type, s.id] as const,
  summary: ["care", "summary"] as const,
  tasks: (days: number) => ["tasks", days] as const,
};

/** Everything a care change can touch: statuses, tasks, summaries, the timelines of plants, systems and vessels. */
export function invalidateCare(qc: QueryClient, { tasks = true } = {}) {
  for (const k of ["care", ...(tasks ? ["tasks"] : []), "plants", "systems", "vessels"])
    void qc.invalidateQueries({ queryKey: [k] });
}

export const useCareStatus = (s: Scope) =>
  useQuery({ queryKey: careKeys.status(s), queryFn: () => apiFetch<ScopeCare[]>(`/api/care/status?${q(s)}`) });
export const useLatestReadings = (s: Scope, enabled = true) =>
  useQuery({
    queryKey: careKeys.latest(s),
    queryFn: () => apiFetch<LatestReadings>(`/api/readings/latest?${q(s)}`),
    enabled,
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
export const useSystemTargets = (id: string, enabled = true) =>
  useQuery({
    queryKey: ["systems", "one", id, "targets"],
    queryFn: () => apiFetch<{ ph?: Range; ec?: Range; water_c?: Range }>(`/api/systems/${id}/targets`),
    enabled,
  });
export const useCareSummary = () =>
  useQuery({ queryKey: careKeys.summary, queryFn: () => apiFetch<CareSummary>("/api/care/summary") });
export const useTasks = (days = 2, enabled = true) =>
  useQuery({ queryKey: careKeys.tasks(days), queryFn: () => apiFetch<TaskView[]>(`/api/tasks?days=${days}`), enabled });
export const useSettings = () =>
  useQuery({ queryKey: ["settings"], queryFn: () => apiFetch<Settings>("/api/settings") });
export const usePatchSettings = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (patch: Partial<Settings>) => apiFetch<Settings>("/api/settings", { method: "PATCH", json: patch }),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["settings"] });
      invalidateCare(qc);
    },
  });
};

function useCareChange<I, O>(fn: (input: I) => Promise<O>) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, onSettled: () => invalidateCare(qc) });
}

const nowIso = () => new Date().toISOString();

/** The timeline a care scope's entries show on. */
const timelineKey = (type: string, id: string) =>
  type === "plant"
    ? [...keys.plant(id), "timeline"]
    : [type === "system" ? "systems" : "vessels", "one", id, "timeline"];

/** A queued entry shows on its timeline at once, marked "waiting to sync" until the sync refreshes it. */
function showQueued(qc: QueryClient, scope: { scope_type: string; scope_id: string }, e: TimelineEvent) {
  qc.setQueryData<TimelineEvent[]>(timelineKey(scope.scope_type, scope.scope_id), (old) => (old ? [e, ...old] : old));
}

const careLabel = (kind: CareKind, data?: Record<string, unknown>) =>
  [CARE_KIND_WORDS[kind], typeof data?.litres === "number" ? `${data.litres} L` : null].filter(Boolean).join(" · ");
const readingLabel = (r: { ph?: number; ec?: number; water_c?: number }) =>
  [
    "Reading",
    [
      r.ph !== undefined && `pH ${r.ph}`,
      r.ec !== undefined && `EC ${r.ec}`,
      r.water_c !== undefined && `${r.water_c} °C`,
    ]
      .filter(Boolean)
      .join(", "),
  ].join(" · ");

/** Logs care now, or queues it offline (design: offline queue). */
export const useLogCare = () => {
  const qc = useQueryClient();
  return useCareChange(async (input: MaintenanceInput) => {
    const body = { ...input, at: input.at ?? nowIso() };
    const r = await sendOrQueue<Logged>({ path: "/api/maintenance", body, label: careLabel(input.kind, input.data) });
    if (isQueued(r))
      showQueued(qc, input, {
        id: `queued:${r.queued_id}`,
        time: body.at,
        kind: "maintenance",
        data: { kind: input.kind, ...(input.data ?? {}), note: input.note ?? null },
      });
    return r;
  });
};
export const useLogReading = () => {
  const qc = useQueryClient();
  return useCareChange(async (input: ReadingInput) => {
    const body = { ...input, at: input.at ?? nowIso() };
    const r = await sendOrQueue<{ entry_id: string; time: string; scope: Scope }>({
      path: "/api/readings",
      body,
      label: readingLabel(input),
    });
    if (isQueued(r))
      showQueued(qc, input, {
        id: `queued:${r.queued_id}`,
        time: body.at,
        kind: "reading",
        data: { ph: input.ph, ec: input.ec, water_c: input.water_c, note: input.note ?? null },
      });
    return r;
  });
};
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

/** Undo for a care save: deletes the log entry or reading it made, or takes a queued one out of the queue. */
export function useUndoCare() {
  const qc = useQueryClient();
  return async (ref: { maintenance_id?: string; reading_entry_id?: string } | Queued) => {
    if (isQueued(ref)) {
      await removeQueued(ref.queued_id);
      const t = queuedTasks.get(ref.queued_id);
      queuedTasks.delete(ref.queued_id);
      if (t)
        for (const [key, list] of qc.getQueriesData<TaskView[]>({ queryKey: ["tasks"] }))
          if (list && !list.some((x) => x.id === t.id))
            qc.setQueryData(
              key,
              [...list, t].sort((x, y) => x.due.localeCompare(y.due)),
            );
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
export function useTaskAction() {
  const qc = useQueryClient();
  return useMutation({
    mutationKey: TASK_ACTION,
    mutationFn: async (a: TaskAction): Promise<{ maintenance_id?: string; reading_entry_id?: string } | Queued> => {
      // Task ids are "rule:<uuid>" or a uuid: URL-safe as they are.
      const path = `/api/tasks/${a.task.id}`;
      const seen = seenAt.get(a) ?? 0;
      const stamp = { at: nowIso(), ...(seen ? { seen_at: new Date(seen).toISOString() } : {}) };
      const what = `${a.task.text || CARE_KIND_WORDS[a.task.kind]} · ${a.task.scope.name}`;
      const task = { kind: a.task.kind, scope_type: a.task.scope.type, scope_id: a.task.scope.id };
      const send =
        a.action === "done"
          ? { path: `${path}/done`, body: { ...a.body, ...stamp, at: a.body.at ?? stamp.at }, label: what }
          : a.action === "snooze"
            ? { path: `${path}/snooze`, body: { days: a.days, ...stamp }, label: `${what} · snoozed ${a.days} d` }
            : { path: `${path}/skip`, body: stamp, label: `${what} · skipped` };
      const r = await sendOrQueue<{ maintenance_id?: string; reading_entry_id?: string } | undefined>({
        ...send,
        task,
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
