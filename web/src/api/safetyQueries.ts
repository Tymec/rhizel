import type {
  RecordSafetyTest,
  SafetyAckRequest,
  SafetyMaintenanceRequest,
  SafetyOverview,
  SafetyTestModeRequest,
  SafetyTestView,
} from "@rhizel/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "./client";
import { liveFallback } from "./liveEvents";
import { useSingleFlight } from "./singleFlight";

export const useSafety = (enabled = true) =>
  useQuery({
    queryKey: ["safety"],
    queryFn: () => apiFetch<SafetyOverview>("/api/safety"),
    enabled,
    refetchInterval: liveFallback,
  });

export const useSafetyTests = (
  opts: { nodeId?: string; entityId?: string; limit?: number; enabled?: boolean } = {},
) => {
  const qs = new URLSearchParams();
  if (opts.nodeId) qs.set("node_id", opts.nodeId);
  if (opts.entityId) qs.set("entity_id", opts.entityId);
  if (opts.limit) qs.set("limit", String(opts.limit));
  const suffix = qs.toString() ? `?${qs.toString()}` : "";
  return useQuery({
    queryKey: ["safety", "tests", opts.nodeId ?? "", opts.entityId ?? "", opts.limit ?? 50],
    queryFn: () => apiFetch<SafetyTestView[]>(`/api/safety/tests${suffix}`),
    enabled: opts.enabled ?? true,
  });
};

function useSafetyMutation<A>(fn: (a: A) => Promise<unknown>) {
  const qc = useQueryClient();
  return useSingleFlight(
    useMutation({
      mutationFn: fn,
      onSettled: () => {
        void qc.invalidateQueries({ queryKey: ["safety"] });
        void qc.invalidateQueries({ queryKey: ["alerts"] });
        void qc.invalidateQueries({ queryKey: ["nodes"] });
      },
    }),
  );
}

export const useSafetyAck = () =>
  useSafetyMutation(({ nodeId, body }: { nodeId: string; body?: SafetyAckRequest }) =>
    apiFetch(`/api/safety/nodes/${encodeURIComponent(nodeId)}/ack`, {
      method: "POST",
      json: body ?? { scope: "latch" },
    }),
  );

export const useSafetySilence = () =>
  useSafetyMutation(({ nodeId, minutes = 15 }: { nodeId: string; minutes?: number }) =>
    apiFetch(`/api/safety/nodes/${encodeURIComponent(nodeId)}/silence`, {
      method: "POST",
      json: { minutes },
    }),
  );

export const useSafetyMaintenance = () =>
  useSafetyMutation(({ nodeId, ...body }: SafetyMaintenanceRequest & { nodeId: string }) =>
    apiFetch(`/api/safety/nodes/${encodeURIComponent(nodeId)}/maintenance`, {
      method: "POST",
      json: body,
    }),
  );

/** Each node's test-mode requests, one after the other (see `useSafetyTestMode`). */
const testModeQueues = new Map<string, Promise<unknown>>();

function inNodeOrder<T>(nodeId: string, fn: () => Promise<T>): Promise<T> {
  const next = (testModeQueues.get(nodeId) ?? Promise.resolve()).catch(() => {}).then(fn);
  testModeQueues.set(nodeId, next);
  void next
    .catch(() => {})
    .finally(() => {
      if (testModeQueues.get(nodeId) === next) testModeQueues.delete(nodeId);
    });
  return next;
}

/**
 * Not single-flight wrapped so back-to-back stop + start across nodes or quick close/unmount are never dropped.
 * A node's requests go out in order, each after the one before has answered: a stop sent while its start is still
 * on the way could otherwise reach the node first and leave that probe in test mode, not latching, for 10 min.
 */
export const useSafetyTestMode = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ nodeId, body }: { nodeId: string; body: SafetyTestModeRequest }) =>
      inNodeOrder(nodeId, () =>
        apiFetch(`/api/safety/nodes/${encodeURIComponent(nodeId)}/test-mode`, {
          method: "POST",
          json: body,
        }),
      ),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["safety"] });
      void qc.invalidateQueries({ queryKey: ["nodes"] });
    },
  });
};

export const useRecordSafetyTest = () =>
  useSafetyMutation((body: RecordSafetyTest) =>
    apiFetch<SafetyTestView>("/api/safety/tests", { method: "POST", json: body }),
  );

export type SimSafetyTriggerInput =
  | { action: "wet"; entity: string }
  | { action: "dry"; entity: string }
  | { action: "fault"; entity: string }
  | { action: "safe_hold"; enabled: boolean }
  | { action: "bus_disagree"; enabled: boolean }
  | { action: "button_maint" }
  | { action: "expire_maint" };

export const useSimSafetyTrigger = () =>
  useSafetyMutation(({ nodeId, body }: { nodeId: string; body: SimSafetyTriggerInput }) =>
    apiFetch(`/api/dev/sims/${encodeURIComponent(nodeId)}/safety`, { method: "POST", json: body }),
  );
