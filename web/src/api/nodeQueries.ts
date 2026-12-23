import type {
  ApplyTemplate,
  BrokerInfo,
  CalibrateRequest,
  CalibrationView,
  LightState,
  NodeAdopt,
  NodeBindings,
  NodeListItem,
  NodePotPatch,
  NodeUpdate,
  NodeView,
  Photo,
  SystemNodeCard,
  TemplateInput,
  TemplatePatch,
  TemplateView,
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

/** A node's photos, newest first (not under the node keys: live updates would refetch them all the time). */
export const useNodePhotos = (id: string) =>
  useQuery({
    queryKey: ["node-photos", id] as const,
    queryFn: () => apiFetch<Photo[]>(`/api/photos?${new URLSearchParams({ owner_type: "node", owner_id: id })}`),
  });
export const useSystemNodes = (systemId: string) =>
  useQuery({
    queryKey: ["nodes", "system", systemId],
    queryFn: () => apiFetch<SystemNodeCard[]>(`/api/systems/${systemId}/nodes`),
    enabled: Boolean(systemId),
    ...LIVE,
  });

/** Node templates: built-ins first, then the grower's own (Settings › Nodes › Templates). */
export const useNodeTemplates = () =>
  useQuery({
    queryKey: ["nodes", "templates"],
    queryFn: () => apiFetch<TemplateView[]>("/api/node-templates"),
  });

/** What saving a template answers: the template and, for a change, how each node using it would change. */
export type TemplateChange = { field: string; from: string; to: string };
export type TemplateNodeDiff = { node_id: string; name: string | null; edited: boolean; changes: TemplateChange[] };
export type TemplateSaved = { template: TemplateView; nodes: TemplateNodeDiff[] };

function useNodeMutation<A, R = unknown>(fn: (a: A) => Promise<R>) {
  const qc = useQueryClient();
  return useSingleFlight(
    useMutation({
      mutationFn: fn,
      onSettled: () => {
        void qc.invalidateQueries({ queryKey: ["nodes"] });
        void qc.invalidateQueries({ queryKey: ["readings"] });
        void qc.invalidateQueries({ queryKey: ["alerts"] });
        // Watch status, the not-watched list and the reading tasks on Today follow the node's pot and settings.
        void qc.invalidateQueries({ queryKey: ["care"] });
      },
    }),
  );
}

export const useUpdateNode = (id: string) =>
  useNodeMutation((patch: NodeUpdate) => apiFetch<NodeView>(`/api/nodes/${id}`, { method: "PATCH", json: patch }));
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

/** Templates and pot settings are online-only, like the other node settings (no offline queue). */
export const useSaveTemplate = () =>
  useNodeMutation(
    async ({ id, body }: { id: string | null; body: TemplateInput | TemplatePatch }): Promise<TemplateSaved> =>
      id === null
        ? { template: await apiFetch<TemplateView>("/api/node-templates", { method: "POST", json: body }), nodes: [] }
        : apiFetch<TemplateSaved>(`/api/node-templates/${id}`, { method: "PATCH", json: body }),
  );
export const useDeleteTemplate = () =>
  useNodeMutation((id: string) => apiFetch<void>(`/api/node-templates/${id}`, { method: "DELETE" }));
export const useApplyTemplate = () =>
  useNodeMutation((body: ApplyTemplate) =>
    apiFetch<{ nodes: NodeView[] }>("/api/node-templates/apply", { method: "POST", json: body }),
  );
export const usePatchNodePot = (id: string) =>
  useNodeMutation((body: NodePotPatch) => apiFetch<NodeView>(`/api/nodes/${id}/pot`, { method: "PATCH", json: body }));
