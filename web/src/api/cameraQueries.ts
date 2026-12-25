import type {
  CameraConnection,
  CameraCreate,
  CameraDetail,
  CameraLive,
  CameraLiveTest,
  CameraPatch,
  CameraSave,
  CameraSpace,
  CameraSpaceAction,
  CameraSpaceView,
  CameraStorageView,
  CamerasFoundView,
  CameraTest,
  EquipmentView,
  Photo,
  TimelapseList,
  TimelapseMode,
  TimelapsePage,
  TimelapseSave,
  TimelapseSummary,
} from "@rhizel/shared";
import {
  keepPreviousData,
  useInfiniteQuery,
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useLayoutEffect, useState } from "react";
import { apiFetch, qs } from "./client";
import { useChangeEquipment, useEquipment } from "./gearQueries";
import { invalidatePhotoViews } from "./plantQueries";

export const POLL_MS = 5000;
/** A test or a save asks the camera while the grower waits; the server gives up sooner than this. */
const SLOW_MS = 30_000;

/** Its address may hold a password: never written to the phone, like the live pictures (offline/persist.ts). */
const detailKey = (id: string) => ["camera", id] as const;
export const liveKey = (id: string) => ["camera-live", id] as const;

const detailQuery = (id: string) => ({
  queryKey: detailKey(id),
  queryFn: () => apiFetch<CameraDetail>(`/api/equipment/${id}/camera`),
});

export const useCameraDetail = (id: string, enabled = true) => useQuery({ ...detailQuery(id), enabled });

/**
 * The cameras announcing themselves on the broker, asked when the Add camera form opens (it takes a second or two).
 * Under "camera", so never written to the phone: an address may hold a password.
 */
export const useFoundCameras = (enabled: boolean) =>
  useQuery({
    queryKey: ["camera", "found"],
    queryFn: () => apiFetch<CamerasFoundView>("/api/cameras/found"),
    enabled,
    retry: false,
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });

/** Every camera in use, in one room or anywhere. */
export function useCameras(locationId?: string): EquipmentView[] {
  const list = useEquipment(locationId ? { location_id: locationId } : {});
  return (list.data ?? []).filter((e) => e.kind === "camera" && e.status === "active");
}

/** The cameras that look at one thing now. */
export function useCamerasSeeing(type: CameraSave["target"]["type"], id: string): EquipmentView[] {
  const connected = useCameras().filter((c) => c.camera);
  const details = useQueries({ queries: connected.map((c) => detailQuery(c.id)) });
  return connected.filter((_, i) => details[i]?.data?.sees.some((s) => s.type === type && s.id === id));
}

/**
 * The newest picture, asked every `everyS` seconds (the camera's own choice) while `active` (the card on screen, the page visible). One query per camera,
 * whoever shows it. A refused or missing login isn't asked about again.
 */
export function useCameraLive(id: string, active: boolean, everyS?: number) {
  return useQuery({
    queryKey: liveKey(id),
    queryFn: () => apiFetch<CameraLive>(`/api/equipment/${id}/camera/live`, { timeoutMs: SLOW_MS }),
    enabled: active,
    retry: false,
    staleTime: 0,
    refetchInterval: (q) => {
      const state = q.state.data?.state;
      return !active || state === "login_refused" || state === "login_missing"
        ? false
        : everyS
          ? everyS * 1000
          : POLL_MS;
    },
  });
}

/**
 * The bytes of one held picture. The one before stays until the new one has arrived (no flicker), and nothing is kept
 * once no one shows it.
 */
export function useFrame(id: string, frame: CameraLive["frame"]) {
  const q = useQuery({
    queryKey: [...liveKey(id), "frame", frame?.id ?? ""],
    queryFn: async () => ({ ...frame!, blob: await apiFetch<Blob>(frame!.url, { as: "blob" }) }),
    enabled: frame !== null,
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: 0,
    retry: false,
    placeholderData: keepPreviousData,
  });
  const src = useObjectUrl(q.data?.blob);
  return { src, frame: q.data, error: q.error };
}

/** A URL for bytes in memory, let go when they change or the picture leaves the screen. */
export function useObjectUrl(blob: Blob | undefined): string | undefined {
  const [url, setUrl] = useState<string>();
  // Before anything is painted: the old one is let go by then.
  useLayoutEffect(() => {
    if (!blob) return setUrl(undefined);
    const made = URL.createObjectURL(blob);
    setUrl(made);
    return () => URL.revokeObjectURL(made);
  }, [blob]);
  return url;
}

export function useTryNow(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => apiFetch<CameraLive>(`/api/equipment/${id}/camera/try`, { method: "POST", timeoutMs: SLOW_MS }),
    onSuccess: (live) => qc.setQueryData(liveKey(id), live),
  });
}

export const testCamera = (body: CameraTest) =>
  apiFetch<Blob>("/api/cameras/test", { method: "POST", json: body, timeoutMs: SLOW_MS, as: "blob" });

/** Answers the first picture of the video. */
export const testLiveVideo = (body: CameraLiveTest) =>
  apiFetch<Blob>("/api/cameras/test-live", { method: "POST", json: body, timeoutMs: SLOW_MS, as: "blob" });

export const useCreateCamera = () =>
  useChangeEquipment((body: CameraCreate) =>
    apiFetch<EquipmentView>("/api/cameras", { method: "POST", json: body, timeoutMs: SLOW_MS }),
  );

export function useConnectCamera(id: string) {
  const qc = useQueryClient();
  const connect = useChangeEquipment((body: CameraConnection) =>
    apiFetch<EquipmentView>(`/api/equipment/${id}/camera`, { method: "PUT", json: body, timeoutMs: SLOW_MS }),
  );
  return useMutation({
    mutationFn: (body: CameraConnection) => connect.mutateAsync(body),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: detailKey(id) });
      void qc.resetQueries({ queryKey: liveKey(id) });
    },
  });
}

export function useSavePicture(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: CameraSave) =>
      apiFetch<Photo>(`/api/equipment/${id}/camera/save`, { method: "POST", json: body, timeoutMs: SLOW_MS }),
    onSuccess: () => invalidatePhotoViews(qc),
  });
}

// ---------------------------------------------------------------------------------------------- timelapse
// Every key starts with "camera", so nothing of it is kept on the phone (offline/persist.ts).

const timelapseKey = (id: string) => ["camera", id, "timelapse"] as const;

export const useTimelapse = (id: string, enabled = true) =>
  useQuery({
    queryKey: timelapseKey(id),
    queryFn: () => apiFetch<TimelapseSummary>(`/api/equipment/${id}/camera/timelapse`),
    enabled,
    // While the first picture is being waited for, so the page fills in by itself.
    refetchInterval: (q) => (q.state.data?.count === 0 && q.state.data.next_at ? 60_000 : false),
  });

/** Oldest first, a page at a time; the page asks for the rest itself. The last mode's list stays until this one's in. */
export const useTimelapsePictures = (id: string, mode: TimelapseMode, enabled = true) =>
  useInfiniteQuery({
    queryKey: [...timelapseKey(id), "pictures", mode],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      apiFetch<TimelapsePage>(
        `/api/equipment/${id}/camera/timelapse/pictures${qs({ mode, after: pageParam, limit: 500 })}`,
      ),
    getNextPageParam: (last) => last.next ?? undefined,
    placeholderData: keepPreviousData,
    enabled,
  });

/** Every camera that has timelapse pictures. */
export const useTimelapses = (enabled: boolean) =>
  useQuery({
    queryKey: ["camera", "timelapses"],
    queryFn: () => apiFetch<TimelapseList>("/api/cameras/timelapses"),
    enabled,
  });

/** Any of its options. The answer is the camera's detail, which is where its own timelapse's link lives. */
export function useSetCameraOptions(id: string) {
  const qc = useQueryClient();
  const change = useChangeEquipment((patch: CameraPatch) =>
    apiFetch<CameraDetail>(`/api/equipment/${id}/camera`, { method: "PATCH", json: patch }),
  );
  return useMutation({
    mutationFn: (patch: CameraPatch) => change.mutateAsync(patch),
    onSuccess: (detail) => qc.setQueryData(detailKey(id), detail),
    onSettled: () => void qc.invalidateQueries({ queryKey: ["activity"] }),
  });
}

// ---------------------------------------------------------------------------------------------- storage

export const useCameraStorage = (enabled = true) =>
  useQuery({
    queryKey: ["camera", "storage"],
    queryFn: () => apiFetch<CameraStorageView>("/api/cameras/storage"),
    enabled,
  });

export const useCameraSpace = (id: string) =>
  useQuery({
    queryKey: ["camera", id, "space"],
    queryFn: () => apiFetch<CameraSpaceView>(`/api/equipment/${id}/camera/space`),
  });

export function useFreeSpace(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (action: CameraSpaceAction) =>
      apiFetch<CameraSpace>(`/api/equipment/${id}/camera/space`, {
        method: "POST",
        json: { action },
        timeoutMs: SLOW_MS,
      }),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["camera"] });
      void qc.invalidateQueries({ queryKey: ["activity"] });
    },
  });
}

export function useSaveStill(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ picture, ...body }: TimelapseSave & { picture: string }) =>
      apiFetch<Photo>(`/api/equipment/${id}/camera/timelapse/pictures/${picture}/save`, {
        method: "POST",
        json: body,
        timeoutMs: SLOW_MS,
      }),
    onSuccess: () => invalidatePhotoViews(qc),
  });
}
