import { onlineManager, QueryClient } from "@tanstack/react-query";
import { screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ApiRequestError, apiFetch } from "../src/api/client";
import { OfflineLine } from "../src/components/OfflineLine";
import { clearPersistedCache, isKept, persister } from "../src/offline/persist";
import { mockApi, renderAt } from "./render";

const client = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });

describe("offline", () => {
  it("says it's offline and how old the data is", async () => {
    const qc = client();
    qc.setQueryData(["tasks"], [], { updatedAt: new Date(2026, 10, 25, 14, 2).getTime() });
    onlineManager.setOnline(false);
    mockApi({});
    renderAt(<OfflineLine />, { path: "/", url: "/", client: qc });
    expect(await screen.findByText("Offline · as of 14:02")).toBeInTheDocument();
  });

  it("keeps no camera address on the phone: it may hold a password", () => {
    expect(isKept(["camera", "x"])).toBe(false);
    expect(isKept(["camera-live", "x"])).toBe(false);
    expect(isKept(["equipment", {}])).toBe(true);
  });

  it("says nothing while online", async () => {
    mockApi({});
    renderAt(<OfflineLine />, { path: "/", url: "/", client: client() });
    expect(screen.queryByText(/Offline/)).toBeNull();
  });

  it("a write that can't wait needs a connection", async () => {
    onlineManager.setOnline(false);
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const err = (await apiFetch("/api/plants/x", { method: "PATCH", json: {} }).catch((e) => e)) as ApiRequestError;
    expect(err).toBeInstanceOf(ApiRequestError);
    expect(err.code).toBe("offline");
    expect(err.message).toBe("Needs a connection");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("an unreachable server counts as offline until it answers again", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Promise.reject(new TypeError("Failed to fetch"))),
    );
    await apiFetch("/api/tasks").catch(() => {});
    expect(onlineManager.isOnline()).toBe(false);
  });

  it("the cache is kept on the phone and cleared on logout", async () => {
    await persister.persistClient({
      timestamp: Date.now(),
      buster: "dev",
      clientState: { mutations: [], queries: [] },
    });
    expect(await persister.restoreClient()).toBeTruthy();
    await clearPersistedCache();
    expect(await persister.restoreClient()).toBeUndefined();
  });
});
