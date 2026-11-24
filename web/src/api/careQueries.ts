import type {
  CareKind,
  CareScope,
  CareStatus,
  DoneInput,
  MaintenanceInput,
  Range,
  ReadingInput,
  RuleInput,
  RulePatch,
  Settings,
  TaskView,
  TimelineEvent,
} from "@hydrocore/shared";
import { type QueryClient, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "./client";

export type Scope = { type: CareScope; id: string };
export type ScopeCare = { scope: Scope & { name: string }; kinds: CareStatus[] };
export type LatestReadings = Partial<Record<"ph" | "ec" | "water_c", { value: number; time: string }>>;
export type CareEntry = {
  id: string;
  kind: CareKind;
  time: string;
  data: Record<string, unknown>;
  note: string | null;
};
export type Rule = {
  id: string;
  scope_type: CareScope;
  scope_id: string;
  kind: CareKind;
  every_days: number | null;
  learn: boolean;
  text: string | null;
  enabled: boolean;
  source: "template" | "user";
};
export type CareSummary = Record<
  string,
  {
    worst: { kind: CareKind; text: string | null; state: CareStatus["state"]; due: string } | null;
    due_count: number;
    reading: { ph?: number; ec?: number; time: string } | null;
  }
>;
export type Logged = { id: string; time: string; scope: Scope };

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

export const useLogCare = () =>
  useCareChange((input: MaintenanceInput) => apiFetch<Logged>("/api/maintenance", { method: "POST", json: input }));
export const useLogReading = () =>
  useCareChange((input: ReadingInput) =>
    apiFetch<{ entry_id: string; time: string; scope: Scope }>("/api/readings", { method: "POST", json: input }),
  );
export const usePatchRule = () =>
  useCareChange(({ id, patch }: { id: string; patch: RulePatch }) =>
    apiFetch<Rule>(`/api/care/rules/${id}`, { method: "PATCH", json: patch }),
  );
export const useCreateRule = () =>
  useCareChange((input: RuleInput) => apiFetch<Rule>("/api/care/rules", { method: "POST", json: input }));
export const useDeleteRule = () =>
  useCareChange((id: string) => apiFetch<void>(`/api/care/rules/${id}`, { method: "DELETE" }));

/** Undo for a care save: deletes the log entry or reading it made. */
export function useUndoCare() {
  const qc = useQueryClient();
  return async (ref: { maintenance_id?: string; reading_entry_id?: string }) => {
    if (ref.maintenance_id) await apiFetch<void>(`/api/maintenance/${ref.maintenance_id}`, { method: "DELETE" });
    if (ref.reading_entry_id) await apiFetch<void>(`/api/readings/${ref.reading_entry_id}`, { method: "DELETE" });
    invalidateCare(qc);
  };
}

const TASK_ACTION = ["task-action"] as const;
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
    mutationFn: (a: TaskAction) => {
      // Task ids are "rule:<uuid>" or a uuid: URL-safe as they are.
      const path = `/api/tasks/${a.task.id}`;
      if (a.action === "done")
        return apiFetch<{ maintenance_id?: string; reading_entry_id?: string }>(`${path}/done`, {
          method: "POST",
          json: a.body,
        });
      if (a.action === "snooze")
        return apiFetch<void>(`${path}/snooze`, { method: "POST", json: { days: a.days } }).then(() => ({}));
      return apiFetch<void>(`${path}/skip`, { method: "POST", json: {} }).then(() => ({}));
    },
    onMutate: async (a) => {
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
