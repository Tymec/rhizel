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
  ) {
    super(message);
    this.name = "ApiRequestError";
  }
}

export type ApiInit = RequestInit & { json?: unknown };

/** Builds a "?a=1&b=2" query string, skipping undefined and empty values. */
export function qs(q: Record<string, string | number | undefined>): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== "") p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : "";
}

/** Same-origin fetch with the session cookie. Resolves to the parsed JSON body (undefined for 204). */
export async function apiFetch<T>(path: string, init: ApiInit = {}): Promise<T> {
  const { json, headers, ...rest } = init;
  const h = new Headers(headers);
  if (json !== undefined) h.set("content-type", "application/json");
  h.set("accept", "application/json");

  const method = (rest.method ?? "GET").toUpperCase();
  // Offline, a write that can't wait in the queue (an edit, a delete) fails plainly instead of hanging.
  if (method !== "GET" && !onlineManager.isOnline()) throw new ApiRequestError(0, "offline", "Needs a connection");

  let res: Response;
  try {
    res = await fetch(path, {
      ...rest,
      headers: h,
      credentials: "include",
      ...(json !== undefined ? { body: JSON.stringify(json) } : {}),
    });
  } catch (err) {
    reportUnreachable();
    throw new ApiRequestError(0, "network", err instanceof Error ? err.message : "Network error");
  }
  if (!onlineManager.isOnline()) reportReachable();

  if (res.status === 204) return undefined as T;
  const body: unknown = await res.json().catch(() => undefined);
  if (res.ok) return body as T;

  const parsed = ApiErrorSchema.safeParse(body);
  if (parsed.success) {
    const { code, message, issues } = parsed.data.error;
    throw new ApiRequestError(res.status, code, message, issues);
  }
  // Not our JSON: a proxy error page, a gateway timeout, …
  throw new ApiRequestError(
    res.status,
    res.status === 401 ? "unauthorized" : "internal",
    res.statusText || `HTTP ${res.status}`,
  );
}
