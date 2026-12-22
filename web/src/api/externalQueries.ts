import type {
  EnvTarget,
  ExtBrowseInput,
  ExtBrowseView,
  ExtDeviceInput,
  ExtDevicePatch,
  ExtDeviceView,
  ExternalView,
  ExtLoginInput,
  ExtLoginMadeView,
  ExtLoginPatch,
  ExtLoginView,
  ExtMetric,
  ExtPeekView,
  ExtPreviewView,
  SeriesRange,
} from "@rhizel/shared";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch, qs } from "./client";
import { useSingleFlight } from "./singleFlight";

const KEY = ["external"] as const;
/** There is no live stream for device values yet: the list and the chips refresh on their own. */
const REFRESH_MS = 30_000;

export const useExternal = (enabled = true) =>
  useQuery({
    queryKey: KEY,
    queryFn: () => apiFetch<ExternalView>("/api/external"),
    refetchInterval: REFRESH_MS,
    refetchOnWindowFocus: true,
    enabled,
  });

/** Everything a device change can move: places, charts, equipment pages, costs. */
const AFTER_DEVICE = [
  "external",
  "env-series",
  "equipment",
  "equipment-detail",
  "light",
  "costs",
  "areas",
  "systems",
  "vessels",
  "batches",
  "plants",
];
function useAfterDevice() {
  const qc = useQueryClient();
  return () => {
    for (const k of AFTER_DEVICE) void qc.invalidateQueries({ queryKey: [k] });
  };
}

export function useCreateDevice() {
  const after = useAfterDevice();
  return useSingleFlight(
    useMutation({
      mutationFn: (body: ExtDeviceInput) =>
        apiFetch<ExtDeviceView>("/api/external/devices", { method: "POST", json: body }),
      onSettled: after,
    }),
  );
}

export function usePatchDevice(id: string) {
  const after = useAfterDevice();
  return useSingleFlight(
    useMutation({
      mutationFn: (body: ExtDevicePatch) =>
        apiFetch<ExtDeviceView>(`/api/external/devices/${id}`, { method: "PATCH", json: body }),
      onSettled: after,
    }),
  );
}

export function useDeleteDevice(id: string) {
  const after = useAfterDevice();
  return useSingleFlight(
    useMutation({
      mutationFn: () => apiFetch<void>(`/api/external/devices/${id}`, { method: "DELETE" }),
      onSettled: after,
    }),
  );
}

/** Listens on a topic for a few seconds (the server answers 429 past three at once, 503 without a broker). */
export const usePeek = () =>
  useMutation({
    mutationFn: (body: { topic: string; wait_s?: number }) =>
      apiFetch<ExtPeekView>("/api/external/peek", { method: "POST", json: body, timeoutMs: 45_000 }),
  });

/**
 * The topic browser: lists the topics heard under a login's prefixes, or one prefix, for `wait_s` seconds. The server
 * answers 429 while another browse runs, 404 for a login that is gone and 503 without a broker. Stores nothing.
 */
export const useBrowse = () =>
  useMutation({
    mutationFn: (body: ExtBrowseInput) =>
      apiFetch<ExtBrowseView>("/api/external/browse", { method: "POST", json: body, timeoutMs: 45_000 }),
  });

export type PreviewBody = {
  topic?: string;
  payload?: string;
  path: string;
  metric: ExtMetric;
  scale: number;
  offset: number;
  on_words?: string[];
  off_words?: string[];
};

/** What a reading would show now. The caller debounces what it passes in. */
export const usePreview = (body: PreviewBody | null) =>
  useQuery({
    queryKey: ["external-preview", body],
    queryFn: () => apiFetch<ExtPreviewView>("/api/external/preview", { method: "POST", json: body }),
    enabled: body !== null,
    placeholderData: keepPreviousData,
    retry: false,
    staleTime: 5_000,
  });

export function useCreateLogin() {
  const qc = useQueryClient();
  return useSingleFlight(
    useMutation({
      mutationFn: (body: ExtLoginInput) =>
        apiFetch<ExtLoginMadeView>("/api/external/logins", { method: "POST", json: body }),
      onSettled: () => qc.invalidateQueries({ queryKey: KEY }),
    }),
  );
}

export function usePatchLogin(id: string) {
  const qc = useQueryClient();
  return useSingleFlight(
    useMutation({
      mutationFn: (body: ExtLoginPatch) =>
        apiFetch<ExtLoginView>(`/api/external/logins/${id}`, { method: "PATCH", json: body }),
      onSettled: () => qc.invalidateQueries({ queryKey: KEY }),
    }),
  );
}

/** The password is in this mutation's result only; it never enters the query cache. */
export function useNewLoginPassword(id: string) {
  const qc = useQueryClient();
  return useSingleFlight(
    useMutation({
      mutationFn: (opts: { take_over?: boolean } = {}) =>
        apiFetch<{ password: string }>(`/api/external/logins/${id}/password`, {
          method: "POST",
          json: opts.take_over ? { take_over: true } : {},
        }),
      gcTime: 0,
      onSettled: () => qc.invalidateQueries({ queryKey: KEY }),
    }),
  );
}

export function useDeleteLogin(id: string) {
  const qc = useQueryClient();
  return useSingleFlight(
    useMutation({
      mutationFn: () => apiFetch<void>(`/api/external/logins/${id}`, { method: "DELETE" }),
      onSettled: () => qc.invalidateQueries({ queryKey: KEY }),
    }),
  );
}

export type EnvPointView = {
  time: string;
  value: number;
  source: "hand" | "device";
  id?: string;
  min?: number;
  max?: number;
};
export type EnvSeriesView = { metric: ExtMetric; unit: string; points: EnvPointView[] };

export const useEnvSeries = (
  target: { type: EnvTarget; id: string },
  metric: ExtMetric,
  range: SeriesRange,
  enabled = true,
) =>
  useQuery({
    queryKey: ["env-series", target.type, target.id, metric, range],
    queryFn: () =>
      apiFetch<EnvSeriesView>(
        `/api/env-series${qs({ target_type: target.type, target_id: target.id, metric, range })}`,
      ),
    placeholderData: keepPreviousData,
    enabled,
  });
