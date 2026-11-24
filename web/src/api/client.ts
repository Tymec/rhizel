import { ApiErrorSchema } from "@hydrocore/shared";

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

/** Same-origin fetch with the session cookie. Resolves to the parsed JSON body (undefined for 204). */
export async function apiFetch<T>(path: string, init: ApiInit = {}): Promise<T> {
  const { json, headers, ...rest } = init;
  const h = new Headers(headers);
  if (json !== undefined) h.set("content-type", "application/json");
  h.set("accept", "application/json");

  let res: Response;
  try {
    res = await fetch(path, {
      ...rest,
      headers: h,
      credentials: "include",
      ...(json !== undefined ? { body: JSON.stringify(json) } : {}),
    });
  } catch (err) {
    throw new ApiRequestError(0, "network", err instanceof Error ? err.message : "Network error");
  }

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
