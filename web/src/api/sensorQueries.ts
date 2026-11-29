import type { AlertView, SeriesRange, SeriesView, SystemTargetView, TargetMetric, TargetsPut } from "@rhizel/shared";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { targetsKey } from "./careQueries";
import { apiFetch } from "./client";
import { liveFallback } from "./liveEvents";

export type AlertFilter = { system_id?: string; node_id?: string; open?: boolean };
const qs = (f: AlertFilter) =>
  new URLSearchParams(
    Object.entries(f)
      .filter(([, v]) => v !== undefined && v !== false)
      .map(([k, v]) => [k, String(v)]),
  ).toString();

/** Alerts (M5a design §6): open first, then the last 30 days. */
export const useAlerts = (f: AlertFilter = {}, enabled = true) =>
  useQuery({
    queryKey: ["alerts", f],
    queryFn: () => apiFetch<AlertView[]>(`/api/alerts${qs(f) ? `?${qs(f)}` : ""}`),
    refetchInterval: () => (liveFallback() === false ? false : 30_000),
    enabled,
  });

/** Open alerts nobody has said "Got it" to: Today's section and the nav count. */
export const useUnseenAlerts = (enabled = true) => {
  const q = useAlerts({ open: true }, enabled);
  return { ...q, data: q.data?.filter((a) => !a.acked_at && !a.test) };
};

export function useAckAlert() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiFetch<AlertView>(`/api/alerts/${id}/ack`, { method: "POST" }),
    onMutate: async (id) => {
      await qc.cancelQueries({ queryKey: ["alerts"] });
      const now = new Date().toISOString();
      for (const [key, list] of qc.getQueriesData<AlertView[]>({ queryKey: ["alerts"] }))
        if (list)
          qc.setQueryData(
            key,
            list.map((a) => (a.id === id ? { ...a, acked_at: a.acked_at ?? now } : a)),
          );
    },
    onSettled: () => void qc.invalidateQueries({ queryKey: ["alerts"] }),
  });
}

export function usePutTargets(systemId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: TargetsPut) =>
      apiFetch<SystemTargetView[]>(`/api/systems/${systemId}/targets`, { method: "PUT", json: body }),
    onSuccess: (list) => qc.setQueryData(targetsKey(systemId), list),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["systems", "one", systemId] });
      void qc.invalidateQueries({ queryKey: ["series", "system", systemId] });
      void qc.invalidateQueries({ queryKey: ["tasks"] });
    },
  });
}

export const useSystemSeries = (systemId: string, metric: TargetMetric, range: SeriesRange, enabled = true) =>
  useQuery({
    queryKey: ["series", "system", systemId, metric, range],
    queryFn: () => apiFetch<SeriesView>(`/api/systems/${systemId}/series?metric=${metric}&range=${range}`),
    placeholderData: keepPreviousData,
    enabled,
  });

export const useEntitySeries = (nodeId: string, entityId: string, range: SeriesRange, enabled = true) =>
  useQuery({
    queryKey: ["series", "node", nodeId, entityId, range],
    queryFn: () =>
      apiFetch<SeriesView>(
        `/api/nodes/${encodeURIComponent(nodeId)}/entities/${encodeURIComponent(entityId)}/series?range=${range}`,
      ),
    placeholderData: keepPreviousData,
    enabled,
  });
