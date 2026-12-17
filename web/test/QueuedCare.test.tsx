import type { TaskView, TimelineEvent } from "@rhizel/shared";
import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, renderHook, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useLogCare, useTaskAction, useUndoCare } from "../src/api/careQueries";
import { useAddJournal, useUploadPhoto } from "../src/api/plantQueries";
import { OfflineLine } from "../src/components/OfflineLine";
import { TimelineList } from "../src/components/Timeline";
import { clearOutbox, list } from "../src/offline/outbox";
import { startReapply } from "../src/offline/reapply";
import { flush } from "../src/offline/sender";
import { mockApi, renderAt, trackClient } from "./render";

const SYS = "11111111-1111-4111-8111-111111111111";
const PLANT = "22222222-2222-4222-8222-222222222222";
const EQ = "44444444-4444-4444-8444-444444444444";
const task: TaskView = {
  id: "rule:33333333-3333-4333-8333-333333333333",
  kind: "water",
  text: null,
  scope: { type: "plant", id: PLANT, name: "Monstera", room: "Bedroom" },
  due: "2026-11-25",
  state: "overdue",
  late_days: 1,
  hint: null,
  litres: null,
  source: "rule",
  settling: null,
};

let qc: QueryClient;
const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={qc}>{children}</QueryClientProvider>
);
beforeEach(async () => {
  await clearOutbox();
  qc = trackClient(
    new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false, networkMode: "always" } },
    }),
  );
});

describe("care made offline", () => {
  it("a care log waits in the outbox and shows on the timeline as waiting to sync", async () => {
    onlineManager.setOnline(false);
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    qc.setQueryData(["systems", "one", SYS, "timeline"], []);
    const stop = startReapply(qc);
    const { result } = renderHook(() => useLogCare(), { wrapper });
    await act(() =>
      result.current.mutateAsync({ scope_type: "system", scope_id: SYS, kind: "top_up", data: { litres: 2 } }),
    );
    const [e] = await list();
    expect(e).toMatchObject({
      path: "/api/maintenance",
      label: "Top up · 2 L",
      body: { kind: "top_up", scope_id: SYS },
    });
    expect(typeof (e!.body as { at?: string }).at).toBe("string");
    expect(fetch).not.toHaveBeenCalled();
    await waitFor(() => expect(qc.getQueryData<TimelineEvent[]>(["systems", "one", SYS, "timeline"])).toHaveLength(1));
    const timeline = qc.getQueryData<TimelineEvent[]>(["systems", "one", SYS, "timeline"])!;
    expect(timeline[0]).toMatchObject({ id: `queued:${e!.id}`, kind: "maintenance", data: { kind: "top_up" } });
    render(<TimelineList events={timeline} />, { wrapper });
    expect(screen.getByText("waiting to sync")).toBeInTheDocument();
    stop();
  });

  it("what was used waits in the outbox with its log", async () => {
    onlineManager.setOnline(false);
    vi.stubGlobal("fetch", vi.fn());
    const { result } = renderHook(() => useLogCare(), { wrapper });
    const uses = [{ product_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", amount: 40 }];
    await act(() =>
      result.current.mutateAsync({
        scope_type: "system",
        scope_id: SYS,
        kind: "reservoir_change",
        data: { litres: 10 },
        uses,
      }),
    );
    const [e] = await list();
    expect(e!.body).toMatchObject({ kind: "reservoir_change", uses });
  });

  it("a connection that drops mid-send queues it with the key already used", async () => {
    let key: string | null = null;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_u: string, init: RequestInit) => {
        key = new Headers(init.headers).get("idempotency-key");
        throw new TypeError("Failed to fetch");
      }),
    );
    const { result } = renderHook(() => useLogCare(), { wrapper });
    await act(() => result.current.mutateAsync({ scope_type: "system", scope_id: SYS, kind: "flush" }));
    const [e] = await list();
    expect(key).toBe(e!.id);
  });

  it("a task done offline leaves Today and carries when the list was loaded", async () => {
    onlineManager.setOnline(false);
    vi.stubGlobal("fetch", vi.fn());
    qc.setQueryData(["tasks", 2], [task], { updatedAt: Date.parse("2026-11-25T13:00:00Z") });
    const { result } = renderHook(() => useTaskAction(), { wrapper });
    await act(() => result.current.mutateAsync({ task, action: "done", body: {} }));
    expect(qc.getQueryData<TaskView[]>(["tasks", 2])).toEqual([]);
    const [e] = await list();
    expect(e).toMatchObject({
      path: `/api/tasks/${task.id}/done`,
      label: "Water · Monstera",
      task: { kind: "water", scope_type: "plant", scope_id: PLANT },
      body: { seen_at: "2026-11-25T13:00:00.000Z" },
    });
  });

  it("undo of a task done offline takes it out of the queue and back onto Today", async () => {
    onlineManager.setOnline(false);
    vi.stubGlobal("fetch", vi.fn());
    qc.setQueryData(["tasks", 2], [task]);
    const action = renderHook(() => useTaskAction(), { wrapper });
    const undo = renderHook(() => useUndoCare(), { wrapper });
    const r = await act(() => action.result.current.mutateAsync({ task, action: "done", body: {} }));
    await act(() => undo.result.current(r));
    expect(await list()).toEqual([]);
    expect(qc.getQueryData<TaskView[]>(["tasks", 2])).toEqual([task]);
  });

  it("a note made offline brings its own id; a photo on it waits for it", async () => {
    onlineManager.setOnline(false);
    vi.stubGlobal("fetch", vi.fn());
    const journal = renderHook(() => useAddJournal(PLANT), { wrapper });
    const r = await act(() => journal.result.current.mutateAsync({ text: "Rooting" }));
    const photo = renderHook(() => useUploadPhoto(), { wrapper });
    await act(() =>
      photo.result.current.mutateAsync({
        ownerType: "journal",
        ownerId: r.id,
        file: new File(["x"], "a.jpg", { type: "image/jpeg" }),
        caption: "",
      }),
    );
    const [note, pic] = await list();
    expect((note!.body as { id: string }).id).toBe(r.id);
    expect(pic).toMatchObject({
      path: "/api/photos",
      after: note!.id,
      body: { owner_type: "journal", owner_id: r.id },
    });
  });

  it("online it goes straight out, with a key", async () => {
    const calls = mockApi({ "POST /api/maintenance": { id: "m1", time: "2026-11-25T14:00:00Z", scope: {} } });
    const { result } = renderHook(() => useLogCare(), { wrapper });
    const out = await act(() => result.current.mutateAsync({ scope_type: "system", scope_id: SYS, kind: "flush" }));
    expect(out).toMatchObject({ id: "m1" });
    expect(calls).toHaveLength(1);
    expect(await list()).toEqual([]);
  });
});

describe("upkeep made offline", () => {
  const upkeepTask: TaskView = {
    ...task,
    id: "rule:55555555-5555-4555-8555-555555555555",
    kind: "clean",
    scope: { type: "equipment", id: EQ, name: "Pump", room: "Bedroom" },
  };

  it("an upkeep log on equipment waits as one maintenance entry and the line counts it", async () => {
    onlineManager.setOnline(false);
    vi.stubGlobal("fetch", vi.fn());
    const { result } = renderHook(() => useLogCare(), { wrapper });
    await act(() => result.current.mutateAsync({ scope_type: "equipment", scope_id: EQ, kind: "clean" }));
    const entries = await list();
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      path: "/api/maintenance",
      body: { scope_type: "equipment", scope_id: EQ, kind: "clean" },
    });
    renderAt(<OfflineLine />, { path: "/", url: "/", client: qc });
    expect(await screen.findByRole("button", { name: /1 waiting to sync/ })).toBeInTheDocument();
  });

  it("when the connection is back it is sent once, with its key", async () => {
    onlineManager.setOnline(false);
    const { result } = renderHook(() => useLogCare(), { wrapper });
    vi.stubGlobal("fetch", vi.fn());
    await act(() => result.current.mutateAsync({ scope_type: "equipment", scope_id: EQ, kind: "clean" }));
    const [e] = await list();
    const sent: { path: string; key: string | null; body: unknown }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (u: string, init: RequestInit) => {
        sent.push({
          path: u,
          key: new Headers(init.headers).get("idempotency-key"),
          body: JSON.parse(init.body as string),
        });
        return new Response(JSON.stringify({ id: "m1" }), {
          status: 201,
          headers: { "content-type": "application/json" },
        });
      }),
    );
    onlineManager.setOnline(true);
    await flush(qc);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ path: "/api/maintenance", key: e!.id, body: { scope_type: "equipment" } });
    expect(await list()).toEqual([]);
  });

  it("an upkeep task done offline leaves Today and is queued with its equipment scope", async () => {
    onlineManager.setOnline(false);
    vi.stubGlobal("fetch", vi.fn());
    qc.setQueryData(["tasks", 2], [upkeepTask]);
    const { result } = renderHook(() => useTaskAction(), { wrapper });
    await act(() => result.current.mutateAsync({ task: upkeepTask, action: "done", body: {} }));
    expect(qc.getQueryData<TaskView[]>(["tasks", 2])).toEqual([]);
    const [e] = await list();
    expect(e).toMatchObject({
      path: `/api/tasks/${upkeepTask.id}/done`,
      task: { kind: "clean", scope_type: "equipment", scope_id: EQ },
    });
  });

  it("upkeep never queues a reading", async () => {
    onlineManager.setOnline(false);
    vi.stubGlobal("fetch", vi.fn());
    const { result } = renderHook(() => useLogCare(), { wrapper });
    await act(() => result.current.mutateAsync({ scope_type: "equipment", scope_id: EQ, kind: "clean" }));
    expect((await list()).filter((e) => e.path === "/api/readings")).toEqual([]);
  });
});
