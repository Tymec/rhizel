import type {
  BrokerInfo,
  CalibrateRequest,
  CalibrationView,
  LightState,
  NodeAdopt,
  NodeAttach,
  NodeBindings,
  NodeListItem,
  NodeUpdate,
  NodeView,
  SystemNodeCard,
  VerifyBindings,
} from "@rhizel/shared";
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
export const useCalibrations = (id: string, enabled = true) =>
  useQuery({
    queryKey: ["nodes", id, "calibrations"],
    queryFn: () => apiFetch<CalibrationView[]>(`/api/nodes/${id}/calibrations`),
    enabled: Boolean(id) && enabled,
  });

function useNodeMutation<A, R = unknown>(fn: (a: A) => Promise<R>) {
  const qc = useQueryClient();
  return useSingleFlight(
    useMutation({
      mutationFn: fn,
      onSettled: () => {
        void qc.invalidateQueries({ queryKey: ["nodes"] });
        void qc.invalidateQueries({ queryKey: ["readings"] });
        void qc.invalidateQueries({ queryKey: ["alerts"] });
      },
    }),
  );
}

export const useUpdateNode = (id: string) =>
  useNodeMutation((patch: NodeUpdate) => apiFetch<NodeView>(`/api/nodes/${id}`, { method: "PATCH", json: patch }));
export const useAttachNode = (id: string) =>
  useNodeMutation((body: NodeAttach) => apiFetch<NodeView>(`/api/nodes/${id}/attach`, { method: "POST", json: body }));
export const useAdoptNode = (id: string) =>
  useNodeMutation((body: NodeAdopt) => apiFetch<NodeView>(`/api/nodes/${id}/adopt`, { method: "POST", json: body }));
export const useUpdateBindings = (id: string) =>
  useNodeMutation((body: NodeBindings) =>
    apiFetch<NodeView>(`/api/nodes/${id}/bindings`, { method: "PUT", json: body }),
  );
export const useVerifyBindings = (id: string) =>
  useNodeMutation((body: VerifyBindings) =>
    apiFetch<{ verified: string[]; node: NodeView }>(`/api/nodes/${id}/verify-bindings`, {
      method: "POST",
      json: body,
    }),
  );
export const useIdentifyNode = (id: string) =>
  useNodeMutation((seconds = 10) =>
    apiFetch<{ ok: boolean }>(`/api/nodes/${id}/identify`, { method: "POST", json: { seconds } }),
  );
export const useTestLight = (id: string) =>
  useNodeMutation((body: { state: LightState; seconds?: number }) =>
    apiFetch<{ ok: boolean; state: LightState; color: string }>(`/api/nodes/${id}/test-light`, {
      method: "POST",
      json: body,
    }),
  );
export const useCalibrateNode = (id: string) =>
  useNodeMutation((body: CalibrateRequest) =>
    apiFetch<{ step: string; data: Record<string, unknown>; calibration?: CalibrationView }>(
      `/api/nodes/${id}/calibrate`,
      { method: "POST", json: body },
    ),
  );
export const useSimTrigger = (id: string) =>
  useNodeMutation((entity_id: string) =>
    apiFetch<{ ok: boolean; entity_id: string; value: boolean }>(`/api/nodes/${id}/sim-trigger`, {
      method: "POST",
      json: { entity_id },
    }),
  );
export const useDetachNode = (id: string) =>
  useNodeMutation(() => apiFetch<NodeView>(`/api/nodes/${id}/detach`, { method: "POST" }));
export const useClearBad = (id: string) =>
  useNodeMutation(() => apiFetch<NodeView>(`/api/nodes/${id}/bad/clear`, { method: "POST" }));
export const useRemoveNode = (id: string) =>
  useNodeMutation(() => apiFetch<void>(`/api/nodes/${id}`, { method: "DELETE" }));
