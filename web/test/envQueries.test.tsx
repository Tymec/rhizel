import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useDeleteEnvReading, useLogEnvReading, useQueuedReadings } from "../src/api/envQueries";
import { clearOutbox, current, list } from "../src/offline/outbox";
import { flush } from "../src/offline/sender";
import { mockApi } from "./render";

const PLANT = "pppppppp-pppp-4ppp-8ppp-ppppppppppp1";
const client = () =>
  new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false, networkMode: "always" } },
  });
const wrap =
  (qc: QueryClient) =>
  ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>;

beforeEach(async () => {
  await clearOutbox();
  onlineManager.setOnline(true);
});
afterEach(() => {
  onlineManager.setOnline(true);
  vi.unstubAllGlobals();
});

describe("light reading hooks", () => {
  it("offline, a reading waits in the queue and shows as pending", async () => {
    onlineManager.setOnline(false);
    const calls = mockApi({});
    const qc = client();
    const { result } = renderHook(
      () => ({ log: useLogEnvReading(), waiting: useQueuedReadings({ type: "plant", id: PLANT }, "lux") }),
      { wrapper: wrap(qc) },
    );
    await act(() =>
      result.current.log.mutateAsync({ target_type: "plant", target_id: PLANT, metric: "lux", value: 23000 }),
    );
    expect(calls).toHaveLength(0);
    expect(await list()).toHaveLength(1);
    await waitFor(() => expect(result.current.waiting).toHaveLength(1));
    expect(current()[0]!.label).toContain("23000 lx");
  });

  it("replay posts once and a log invalidates light, readings and the page", async () => {
    onlineManager.setOnline(false);
    const calls = mockApi({ "POST /api/env-readings": { id: "x" } });
    const qc = client();
    const spy = vi.spyOn(qc, "invalidateQueries");
    const { result } = renderHook(() => useLogEnvReading(), { wrapper: wrap(qc) });
    await act(() => result.current.mutateAsync({ target_type: "plant", target_id: PLANT, metric: "lux", value: 900 }));
    onlineManager.setOnline(true);
    await flush(qc);
    expect(calls.filter((c) => c.method === "POST")).toHaveLength(1);
    expect(calls[0]!.body).toMatchObject({ target_id: PLANT, metric: "lux", value: 900 });
    const keys = spy.mock.calls.map((c) => (c[0]?.queryKey as string[] | undefined)?.[0]);
    expect(keys).toEqual(expect.arrayContaining(["light", "env-readings", "equipment-detail"]));
  });

  it("a delete needs a connection", async () => {
    onlineManager.setOnline(false);
    const calls = mockApi({});
    const { result } = renderHook(() => useDeleteEnvReading(), { wrapper: wrap(client()) });
    await act(async () => {
      await result.current.mutateAsync("e1").catch(() => {});
    });
    expect(calls).toHaveLength(0);
    await waitFor(() => expect(result.current.error?.message).toBe("Needs a connection"));
  });
});
