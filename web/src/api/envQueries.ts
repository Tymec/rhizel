import type {
  EnvMetric,
  EnvReadingInput,
  EnvReadingView,
  EnvTarget,
  EquipmentDetail,
  LightResult,
} from "@rhizel/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type OutboxEntry, useOutbox } from "../offline/outbox";
import { sendOrQueue } from "../offline/queue";
import { strings } from "../strings";
import { apiFetch, qs, serverNow } from "./client";

export type LightTarget = { type: "plant" | "system" | "vessel" | "batch" | "area"; id: string };
export type ReadingQuery = { target_type: EnvTarget; target_id: string; metric: EnvMetric; limit?: number };

const ek = {
  light: (t: LightTarget) => ["light", t.type, t.id] as const,
  readings: (q: ReadingQuery) => ["env-readings", q.target_type, q.target_id, q.metric, q.limit ?? null] as const,
  detail: (id: string) => ["equipment-detail", id] as const,
};

/** A target's light now: lux, DLI and verdicts together (the web picks what to show from the Light setting). */
export const useLight = (target: LightTarget, enabled = true) =>
  useQuery({
    queryKey: ek.light(target),
    queryFn: () => apiFetch<LightResult>(`/api/light${qs(target)}`),
    enabled: enabled && target.id !== "",
  });

/** Newest first. */
export const useEnvReadings = (q: ReadingQuery, enabled = true) =>
  useQuery({
    queryKey: ek.readings(q),
    queryFn: () => apiFetch<EnvReadingView[]>(`/api/env-readings${qs(q)}`),
    enabled: enabled && q.target_id !== "",
  });

/** The equipment page: the view, this month's electricity and its readings. */
export const useEquipmentDetail = (id: string) =>
  useQuery({
    queryKey: ek.detail(id),
    queryFn: () => apiFetch<EquipmentDetail>(`/api/equipment/${id}`),
    enabled: id !== "",
  });

const KEYS = ["light", "env-readings", "equipment-detail", "affects", "equipment"];

const label = (r: EnvReadingInput) => strings.light.queuedLabel(r.metric === "lux" ? `${r.value} lx` : `${r.value} °C`);

/** Logs a reading now, or queues it offline (design: offline queue). */
export function useLogEnvReading() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: EnvReadingInput) =>
      sendOrQueue<EnvReadingView>({
        path: "/api/env-readings",
        body: { ...input, time: input.time ?? serverNow().toISOString() },
        label: label(input),
      }),
    onSettled: () => {
      for (const k of KEYS) void qc.invalidateQueries({ queryKey: [k] });
    },
  });
}

/** Deletes one reading (online only: a delete can't wait in the queue). */
export function useDeleteEnvReading() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiFetch<{ deleted: true }>(`/api/env-readings/${id}`, { method: "DELETE" }),
    onSettled: () => {
      for (const k of KEYS) void qc.invalidateQueries({ queryKey: [k] });
    },
  });
}

/** Readings of a thing still waiting in the outbox (shown "waiting to sync" in its list). */
export function useQueuedReadings(target: { type: EnvTarget | "batch"; id: string }, metric: EnvMetric) {
  const outbox = useOutbox();
  return outbox.filter((e: OutboxEntry) => {
    if (e.path !== "/api/env-readings" || e.state === "failed") return false;
    const b = e.body as Partial<EnvReadingInput> | undefined;
    return b?.target_id === target.id && b?.metric === metric;
  });
}
