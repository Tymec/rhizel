import { describe, expect, it, vi } from "vitest";
import { ApiRequestError, apiFetch } from "../src/api/client";

const jsonResponse = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("apiFetch", () => {
  it("returns parsed JSON and sends cookies same-origin", async () => {
    const fetch = vi.fn().mockResolvedValue(jsonResponse(200, { ok: true }));
    vi.stubGlobal("fetch", fetch);
    expect(await apiFetch("/api/health")).toEqual({ ok: true });
    expect(fetch).toHaveBeenCalledWith("/api/health", expect.objectContaining({ credentials: "include" }));
  });

  it("sends json bodies", async () => {
    const fetch = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetch);
    expect(await apiFetch("/api/auth/login", { method: "POST", json: { password: "pw" } })).toBeUndefined();
    const init = fetch.mock.calls[0]![1] as RequestInit;
    expect(init.body).toBe('{"password":"pw"}');
    expect(new Headers(init.headers).get("content-type")).toBe("application/json");
  });

  it("maps API errors", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          jsonResponse(400, { error: { code: "invalid_input", message: "Name is required", issues: [1] } }),
        ),
    );
    const err = await apiFetch("/api/locations").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiRequestError);
    expect(err).toMatchObject({ status: 400, code: "invalid_input", message: "Name is required", issues: [1] });
  });

  it("carries the Retry-After wait of a 429, and ignores the header on other errors", async () => {
    const limited = new Response(JSON.stringify({ error: { code: "rate_limited", message: "Too many" } }), {
      status: 429,
      headers: { "content-type": "application/json", "retry-after": "42" },
    });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(limited));
    const err = await apiFetch("/api/auth/login", { method: "POST", json: {} }).catch((e: unknown) => e);
    expect(err).toMatchObject({ status: 429, code: "rate_limited", retryAfterSec: 42 });
    const other = new Response(JSON.stringify({ error: { code: "internal", message: "x" } }), {
      status: 500,
      headers: { "content-type": "application/json", "retry-after": "5" },
    });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(other));
    expect(await apiFetch("/api/x").catch((e: unknown) => e)).toMatchObject({ retryAfterSec: undefined });
  });

  it("maps non-JSON error responses", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("<html>Bad gateway</html>", { status: 502 })));
    const err = await apiFetch("/api/locations").catch((e: unknown) => e);
    expect(err).toMatchObject({ status: 502, code: "internal" });
  });

  it("maps network errors", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
    const err = await apiFetch("/api/locations").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiRequestError);
    expect(err).toMatchObject({ status: 0, code: "network" });
  });
});
