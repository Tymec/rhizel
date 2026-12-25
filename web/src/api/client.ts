import { ApiErrorSchema } from "@rhizel/shared";
import { onlineManager } from "@tanstack/react-query";
import { reportReachable, reportUnreachable } from "../offline/online";

/** Any failed API call. `status: 0, code: "network"` means the server couldn't be reached. */
export class ApiRequestError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly issues?: unknown,
    /** From the Retry-After header of a 429: whole seconds until trying again is worth it. */
    readonly retryAfterSec?: number,
  ) {
    super(message);
    this.name = "ApiRequestError";
  }
}

/** `timeoutMs`: give up after that long (a hung request on flaky Wi-Fi counts as no connection). */
export type ApiInit = RequestInit & { json?: unknown; timeoutMs?: number; as?: "blob" | "stream" };

/** Builds a "?a=1&b=2" query string, skipping undefined and empty values. */
export function qs(q: Record<string, string | number | undefined>): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== "") p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : "";
}

/** Server clock minus phone clock, learned from the Date header of each answer (whole seconds). */
let clockOffset = 0;
/** Resets the learned clock offset (used by test teardown). */
export function resetClockOffset(): void {
  clockOffset = 0;
}
/** Now by the server's clock: times the phone sends (when something was done or last seen) must match the server's. */
export const serverNow = (): Date => new Date(Date.now() + clockOffset);
/** A phone time (like when a list was loaded) on the server's clock. */
export const toServerTime = (ms: number): Date => new Date(ms + clockOffset);

/**
 * Same-origin fetch with the session cookie. Resolves to the parsed JSON body (undefined for 204), the bytes with
 * `as: "blob"`, or the answer itself, still coming in, with `as: "stream"`.
 */
export async function apiFetch<T>(path: string, init: ApiInit = {}): Promise<T> {
  const { json, headers, timeoutMs, as, ...rest } = init;
  const h = new Headers(headers);
  if (json !== undefined) h.set("content-type", "application/json");
  // Video goes under this name because WebKit takes the usual one (x-mixed-replace) apart by itself.
  h.set("accept", as === "stream" ? "multipart/mixed" : "application/json");

  const method = (rest.method ?? "GET").toUpperCase();
  // Offline, a write that can't wait in the queue (an edit, a delete) fails plainly instead of hanging. Logging in
  // and out always try: right after a blip the app may still think it's offline.
  if (method !== "GET" && !onlineManager.isOnline() && !path.startsWith("/api/auth/"))
    throw new ApiRequestError(0, "offline", "Needs a connection");

  let res: Response;
  try {
    res = await fetch(path, {
      ...rest,
      headers: h,
      credentials: "include",
      ...(timeoutMs ? { signal: AbortSignal.timeout(timeoutMs) } : {}),
      ...(json !== undefined ? { body: JSON.stringify(json) } : {}),
    });
  } catch (err) {
    // Stopped by whoever asked: says nothing about the connection.
    if (rest.signal?.aborted) throw err;
    reportUnreachable();
    throw new ApiRequestError(0, "network", err instanceof Error ? err.message : "Network error");
  }
  if (!onlineManager.isOnline()) reportReachable();
  const date = Date.parse(res.headers.get("date") ?? "");
  if (Number.isFinite(date)) clockOffset = date - Date.now();

  if (res.status === 204) return undefined as T;
  if (res.ok && as === "stream") return res as T;
  if (res.ok && as === "blob") return (await res.blob()) as T;
  const body: unknown = await res.json().catch(() => undefined);
  if (res.ok) return body as T;

  const retryAfter = Number.parseInt(res.headers.get("retry-after") ?? "", 10);
  const retryAfterSec = res.status === 429 && retryAfter > 0 ? retryAfter : undefined;
  const parsed = ApiErrorSchema.safeParse(body);
  if (parsed.success) {
    const { code, message, issues } = parsed.data.error;
    throw new ApiRequestError(res.status, code, message, issues, retryAfterSec);
  }
  // Not our JSON: a proxy error page, a gateway timeout, …
  throw new ApiRequestError(
    res.status,
    res.status === 401 ? "unauthorized" : "internal",
    res.statusText || `HTTP ${res.status}`,
    undefined,
    retryAfterSec,
  );
}
