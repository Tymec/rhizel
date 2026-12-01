import type { BrokerInfo, NodeAttach, NodeListItem, NodeUpdate, NodeView, SystemNodeCard } from "@rhizel/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "./client";
import { liveFallback } from "./liveEvents";
import { useSingleFlight } from "./singleFlight";

/** Node pages: live events keep them fresh; while the stream is down they poll every 5 s (M5a design §5). */
const LIVE = { refetchInterval: liveFallback, refetchOnWindowFocus: true } as const;

export const useBroker = () =>
  useQuery({ queryKey: ["nodes", "broker"], queryFn: () => apiFetch<BrokerInfo>("/api/nodes/broker") });
export const useNodes = (removed = false) =>
  useQuery({
    queryKey: ["nodes", "list", removed],
    queryFn: () => apiFetch<NodeListItem[]>(`/api/nodes${removed ? "?removed=true" : ""}`),
    ...LIVE,
  });
export const useNode = (id: string, enabled = true) =>
  useQuery({ queryKey: ["nodes", id], queryFn: () => apiFetch<NodeView>(`/api/nodes/${id}`), enabled, ...LIVE });
export const useSystemNodes = (systemId: string) =>
  useQuery({
    queryKey: ["nodes", "system", systemId],
    queryFn: () => apiFetch<SystemNodeCard[]>(`/api/systems/${systemId}/nodes`),
    enabled: Boolean(systemId),
    ...LIVE,
  });

function useNodeMutation<A>(fn: (a: A) => Promise<unknown>) {
  const qc = useQueryClient();
  return useSingleFlight(
    useMutation({
      mutationFn: fn,
      onSettled: () => {
        void qc.invalidateQueries({ queryKey: ["nodes"] });
        void qc.invalidateQueries({ queryKey: ["readings"] });
      },
    }),
  );
}

export const useUpdateNode = (id: string) =>
  useNodeMutation((patch: NodeUpdate) => apiFetch<NodeView>(`/api/nodes/${id}`, { method: "PATCH", json: patch }));
export const useAttachNode = (id: string) =>
  useNodeMutation((body: NodeAttach) => apiFetch<NodeView>(`/api/nodes/${id}/attach`, { method: "POST", json: body }));
export const useDetachNode = (id: string) =>
  useNodeMutation(() => apiFetch<NodeView>(`/api/nodes/${id}/detach`, { method: "POST" }));
export const useClearBad = (id: string) =>
  useNodeMutation(() => apiFetch<NodeView>(`/api/nodes/${id}/bad/clear`, { method: "POST" }));
export const useRemoveNode = (id: string) =>
  useNodeMutation(() => apiFetch<void>(`/api/nodes/${id}`, { method: "DELETE" }));
