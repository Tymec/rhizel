import type {
  AppriseTargetInput,
  AppriseTargetPatch,
  DeviceView,
  HeartbeatInput,
  NotifyView,
  PushDeviceInput,
  TargetView,
  Topic,
  Topics,
} from "@rhizel/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "./client";

const KEY = ["notify"];
export const useNotify = () => useQuery({ queryKey: KEY, queryFn: () => apiFetch<NotifyView>("/api/notify") });

/** A mutation that refreshes the notifications view when it settles (a test also updates the last result). */
function useNotifyChange<I, O>(fn: (input: I) => Promise<O>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["welcome"] });
      return qc.invalidateQueries({ queryKey: KEY });
    },
  });
}

export const useAddTarget = () =>
  useNotifyChange((input: AppriseTargetInput) =>
    apiFetch<TargetView>("/api/notify/targets", { method: "POST", json: input }),
  );
export const usePatchTarget = () =>
  useNotifyChange(({ id, patch }: { id: string; patch: AppriseTargetPatch }) =>
    apiFetch<TargetView>(`/api/notify/targets/${id}`, { method: "PATCH", json: patch }),
  );
export const useRemoveTarget = () =>
  useNotifyChange((id: string) => apiFetch<void>(`/api/notify/targets/${id}`, { method: "DELETE" }));
/** A test, or one category's (M5a); sent whatever the destination receives. */
export const useTestTarget = () =>
  useNotifyChange(({ id, topic }: { id: string; topic?: Topic }) =>
    apiFetch<void>(`/api/notify/targets/${id}/test`, { method: "POST", ...(topic && { json: { topic } }) }),
  );

export const useAddDevice = () =>
  useNotifyChange((input: PushDeviceInput) =>
    apiFetch<{ id: string }>("/api/notify/push/devices", { method: "POST", json: input }),
  );
export const useDeviceTopics = () =>
  useNotifyChange(({ id, topics }: { id: string; topics: Topics }) =>
    apiFetch<DeviceView>(`/api/notify/push/devices/${id}`, { method: "PATCH", json: { topics } }),
  );
export const useRemoveDevice = () =>
  useNotifyChange((id: string) => apiFetch<void>(`/api/notify/push/devices/${id}`, { method: "DELETE" }));
export const useTestDevice = () =>
  useNotifyChange(({ id, topic }: { id: string; topic?: Topic }) =>
    apiFetch<void>(`/api/notify/push/devices/${id}/test`, { method: "POST", ...(topic && { json: { topic } }) }),
  );

export const useSaveHeartbeat = () =>
  useNotifyChange((input: HeartbeatInput) =>
    apiFetch<NotifyView>("/api/notify/heartbeat", { method: "PUT", json: input }),
  );
export const usePingHeartbeat = () =>
  useNotifyChange(() => apiFetch<void>("/api/notify/heartbeat/test", { method: "POST" }));

/** The id of the push device this browser registered, so its row can say "this device". */
const DEVICE_KEY = "rz-push-device";
export function thisDeviceId(): string | null {
  try {
    return localStorage.getItem(DEVICE_KEY);
  } catch {
    return null;
  }
}
export function rememberThisDevice(id: string | null): void {
  try {
    if (id) localStorage.setItem(DEVICE_KEY, id);
    else localStorage.removeItem(DEVICE_KEY);
  } catch {
    // blocked storage: the row just won't say "this device"
  }
}

export const pushSupported = () =>
  typeof window !== "undefined" && "Notification" in window && "PushManager" in window && "serviceWorker" in navigator;

export class PushBlockedError extends Error {
  constructor() {
    super("blocked");
    this.name = "PushBlockedError";
  }
}

/** The permission prompt was closed without an answer; asking again is allowed. */
export class PushDismissedError extends Error {
  constructor() {
    super("dismissed");
    this.name = "PushDismissedError";
  }
}

function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const b64 = base64url
    .replace(/-/g, "+")
    .replace(/_/g, "/")
    .padEnd(Math.ceil(base64url.length / 4) * 4, "=");
  const raw = atob(b64);
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

/** A short name for this browser: "Android · Chrome", "iPhone", "Firefox · Linux"… */
function deviceLabel(ua = navigator.userAgent): string {
  const os = /iPhone/.test(ua)
    ? "iPhone"
    : /iPad/.test(ua)
      ? "iPad"
      : /Android/.test(ua)
        ? "Android"
        : /Windows/.test(ua)
          ? "Windows"
          : /Mac OS X/.test(ua)
            ? "Mac"
            : /Linux/.test(ua)
              ? "Linux"
              : "";
  const browser = isSamsungInternet(ua)
    ? "Samsung Internet"
    : /Edg\//.test(ua)
      ? "Edge"
      : /Firefox\//.test(ua)
        ? "Firefox"
        : /Chrome\//.test(ua)
          ? "Chrome"
          : /Safari\//.test(ua)
            ? "Safari"
            : "";
  if (os === "iPhone" || os === "iPad") return os;
  if (os === "Android") return browser ? `Android · ${browser}` : "Android";
  return [browser, os].filter(Boolean).join(" · ") || "Browser";
}

/** Running as the installed app (no address bar to find a hidden prompt in). */
export const INSTALLED_QUERY = "(display-mode: standalone)";
export const runsInstalled = () =>
  typeof window !== "undefined" &&
  (window.matchMedia?.(INSTALLED_QUERY).matches === true ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true);

/** Samsung Internet installs the app as its own Android app, which never shows the permission question. */
export const isSamsungInternet = (ua = navigator.userAgent) => /SamsungBrowser\//.test(ua);

/** The browser didn't answer the permission question in time (Chrome hides it behind an address-bar icon). */
export class PushPromptPendingError extends Error {
  constructor() {
    super("prompt pending");
    this.name = "PushPromptPendingError";
  }
}
/** The service worker never became ready, so there's nothing to subscribe with. */
export class PushWorkerError extends Error {
  constructor() {
    super("worker not ready");
    this.name = "PushWorkerError";
  }
}

/** How long to wait for the permission answer and the service worker before saying why nothing happens. */
const PUSH_WAIT = { permissionMs: 30_000, workerMs: 15_000 };

function within<T>(p: Promise<T>, ms: number, timeout: () => Error): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(timeout()), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      },
    );
  });
}

/** Asks for permission and subscribes this browser to push. Throws PushBlockedError when refused, PushDismissedError when the prompt was closed. */
export async function subscribeThisDevice(publicKey: string): Promise<PushDeviceInput> {
  const permission = await within(
    Notification.requestPermission(),
    PUSH_WAIT.permissionMs,
    () => new PushPromptPendingError(),
  );
  if (permission === "default") throw new PushDismissedError();
  if (permission !== "granted") throw new PushBlockedError();
  const reg = await within(navigator.serviceWorker.ready, PUSH_WAIT.workerMs, () => new PushWorkerError());
  const sub =
    (await reg.pushManager.getSubscription()) ??
    (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) }));
  const json = sub.toJSON() as { endpoint: string; keys: { p256dh: string; auth: string } };
  return { endpoint: json.endpoint, keys: { p256dh: json.keys.p256dh, auth: json.keys.auth }, label: deviceLabel() };
}
