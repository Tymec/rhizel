import type { TaskView, TimelineEvent } from "@rhizel/shared";
import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useLogCare, useTaskAction, useUndoCare } from "../src/api/careQueries";
import { apiFetch } from "../src/api/client";
import { OfflineLine } from "../src/components/OfflineLine";
import { Skeleton } from "../src/components/Skeleton";
import { clearOutbox, enqueue, list, type NewEntry, remove, update } from "../src/offline/outbox";
import { startReapply } from "../src/offline/reapply";
import { flush, resumeAfterLogin, SEND_TIMEOUT } from "../src/offline/sender";
import { Settings } from "../src/pages/Settings";
import { strings } from "../src/strings";
import { mockApi, renderAt } from "./render";

const SYS = "11111111-1111-4111-8111-111111111111";
const PLANT = "22222222-2222-4222-8222-222222222222";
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
const entry = (over: Partial<NewEntry> = {}): NewEntry => ({
  id: crypto.randomUUID(),
  method: "POST",
  path: "/api/readings",
  body: { ph: 6 },
  at: new Date(2026, 10, 25, 14, 31).toISOString(),
  label: "Reading · pH 6",
  ...over,
});
const json = (status: number, body?: unknown) =>
  new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

let qc: QueryClient;
const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={qc}>{children}</QueryClientProvider>
);
beforeEach(async () => {
  await clearOutbox();
  qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false, networkMode: "always" } },
  });
  await resumeAfterLogin(qc);
});
afterEach(() => {
  onlineManager.setOnline(true);
  vi.useRealTimers();
});

describe("the sender, after review", () => {
  it("a server error is tried three times, then shown; the rest still go", async () => {
    const bad = await enqueue(entry());
    const good = await enqueue(entry({ path: "/api/maintenance", body: { kind: "flush" } }));
    let goodSent = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url === "/api/readings") return json(500, {});
        goodSent++;
        return json(201, {});
      }),
    );
    for (let i = 0; i < 3; i++) await flush(qc);
    expect(goodSent).toBe(1);
    const [only] = await list();
    expect(only).toMatchObject({ id: bad.id, state: "failed", error: "The server couldn't take it (HTTP 500)." });
    expect((await list()).some((e) => e.id === good.id)).toBe(false);
  });

  it("too many requests waits instead of failing", async () => {
    await enqueue(entry());
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => json(429, { error: { code: "rate_limited", message: "Slow down" } })),
    );
    await flush(qc);
    expect((await list())[0]!.state).toBe("waiting");
  });

  it("a send that hangs is given up on and tried later", async () => {
    SEND_TIMEOUT.ms = 30;
    try {
      await enqueue(entry());
      vi.stubGlobal(
        "fetch",
        vi.fn(
          (_u: string, init: RequestInit) =>
            new Promise((_r, reject) =>
              init.signal?.addEventListener("abort", () => reject(new DOMException("t", "TimeoutError"))),
            ),
        ),
      );
      await flush(qc);
      expect((await list())[0]!.state).toBe("waiting");
    } finally {
      SEND_TIMEOUT.ms = 20_000;
    }
  });

  it("only a done gets 'Log it anyway'; a snooze refused the same way doesn't", async () => {
    const t = { kind: "water", scope_type: "plant", scope_id: PLANT };
    await enqueue(entry({ path: `/api/tasks/${task.id}/snooze`, body: { days: 1 }, task: t }));
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        json(409, { error: { code: "conflict", message: "Water was already done by Claude at 14:12." } }),
      ),
    );
    await flush(qc);
    expect((await list())[0]!.conflict).toBeUndefined();
  });

  it("calling flush while offline does not block a later online flush", async () => {
    await enqueue(entry());
    onlineManager.setOnline(false);
    await flush(qc);
    onlineManager.setOnline(true);
    const sendMock = vi.fn(async () => json(201, {}));
    vi.stubGlobal("fetch", sendMock);
    await flush(qc);
    expect(sendMock).toHaveBeenCalledTimes(1);
    expect(await list()).toEqual([]);
  });

  it("an entry taken out while a sync runs isn't sent", async () => {
    const a = await enqueue(entry());
    const b = await enqueue(entry());
    const sent: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_u: string, init: RequestInit) => {
        const key = new Headers(init.headers).get("idempotency-key")!;
        sent.push(key);
        if (key === a.id) await remove(b.id);
        return json(201, {});
      }),
    );
    await flush(qc);
    expect(sent).toEqual([a.id]);
  });
});

describe("undo, after review", () => {
  it("undo of a log that already synced deletes it on the server", async () => {
    onlineManager.setOnline(false);
    vi.stubGlobal("fetch", vi.fn());
    const log = renderHook(() => useLogCare(), { wrapper });
    const undo = renderHook(() => useUndoCare(), { wrapper });
    const r = await act(() => log.result.current.mutateAsync({ scope_type: "system", scope_id: SYS, kind: "flush" }));
    onlineManager.setOnline(true);
    const calls = mockApi({
      "POST /api/maintenance": { id: "m9", time: "x", scope: {} },
      "DELETE /api/maintenance/m9": undefined,
    });
    await flush(qc);
    await act(() => undo.result.current(r));
    expect(calls.some((c) => c.method === "DELETE" && c.path === "/api/maintenance/m9")).toBe(true);
  });
});

describe("the optimistic view survives a refetch", () => {
  it("a task done offline stays off Today when the list comes back from the server first", async () => {
    onlineManager.setOnline(false);
    vi.stubGlobal("fetch", vi.fn());
    const stop = startReapply(qc);
    qc.setQueryData(["tasks", 2], [task]);
    const action = renderHook(() => useTaskAction(), { wrapper });
    await act(() => action.result.current.mutateAsync({ task, action: "done", body: {} }));
    qc.setQueryData(["tasks", 2], [task]); // the server's list, fetched before the done went out
    await waitFor(() => expect(qc.getQueryData<TaskView[]>(["tasks", 2])).toEqual([]));
    stop();
  });

  it("a queued entry's timeline mark comes back after a refetch, and goes once it failed", async () => {
    onlineManager.setOnline(false);
    vi.stubGlobal("fetch", vi.fn());
    const stop = startReapply(qc);
    const key = ["systems", "one", SYS, "timeline"];
    qc.setQueryData(key, []);
    const log = renderHook(() => useLogCare(), { wrapper });
    await act(() => log.result.current.mutateAsync({ scope_type: "system", scope_id: SYS, kind: "flush" }));
    qc.setQueryData(key, []); // refetched without it
    await waitFor(() => expect(qc.getQueryData<TimelineEvent[]>(key)).toHaveLength(1));
    const [e] = await list();
    await update(e!.id, { state: "failed", error: "x" });
    await waitFor(() => expect(qc.getQueryData<TimelineEvent[]>(key)).toEqual([]));
    stop();
  });

  it("an online write waits behind ones already queued", async () => {
    await enqueue(entry());
    const fetch = vi.fn(async () => json(201, {}));
    vi.stubGlobal("fetch", fetch);
    const log = renderHook(() => useLogCare(), { wrapper });
    const r = await act(() => log.result.current.mutateAsync({ scope_type: "system", scope_id: SYS, kind: "flush" }));
    expect(r).toHaveProperty("queued_id");
  });
});

describe("the rest", () => {
  it("logging in works right after a blip", async () => {
    onlineManager.setOnline(false);
    const calls = mockApi({ "POST /api/auth/login": undefined });
    await apiFetch("/api/auth/login", { method: "POST", json: { password: "x" } });
    expect(calls).toHaveLength(1);
  });

  it("a page never loaded on this phone says so offline", () => {
    onlineManager.setOnline(false);
    render(<Skeleton kind="page" />, { wrapper });
    expect(screen.getByText(strings.offline.notLoaded)).toBeInTheDocument();
  });

  it("the amber line still says it's offline", async () => {
    mockApi({});
    onlineManager.setOnline(false);
    const e = await enqueue(entry());
    await update(e.id, { state: "failed", error: "x" });
    renderAt(<OfflineLine />, { path: "/", url: "/", client: qc });
    expect(await screen.findByRole("button", { name: /^Offline · 1 didn't sync/ })).toBeInTheDocument();
  });

  it("log it anyway keeps the amount and the note", async () => {
    mockApi({});
    onlineManager.setOnline(false);
    const e = await enqueue(
      entry({
        path: `/api/tasks/${task.id}/done`,
        body: { data: { litres: 5 } },
        task: { kind: "top_up", scope_type: "system", scope_id: SYS, note: "Fill to the line" },
      }),
    );
    await update(e.id, { state: "failed", conflict: true, error: "Top up was already done by Claude at 14:12." });
    renderAt(<OfflineLine />, { path: "/", url: "/", client: qc });
    await userEvent.click(await screen.findByRole("button", { name: /didn't sync/ }));
    await userEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Log it anyway" }));
    await waitFor(async () =>
      expect((await list())[0]).toMatchObject({
        path: "/api/maintenance",
        body: { data: { litres: 5 }, note: "Fill to the line" },
      }),
    );
  });

  it("logging out offline keeps the queue and stays logged in", async () => {
    mockApi({ "GET /api/notify": { push: { devices: [], public_key: "x" }, targets: [], heartbeat: {} } });
    const mocked = globalThis.fetch;
    // Offline for real: the logout request itself can't get out.
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string, init?: RequestInit) =>
        url === "/api/auth/logout" ? Promise.reject(new TypeError("Failed to fetch")) : mocked(url, init),
      ),
    );
    await enqueue(entry());
    onlineManager.setOnline(false);
    const { router } = renderAt(<Settings />, { path: "/settings", url: "/settings", client: qc });
    await userEvent.click(await screen.findByRole("button", { name: strings.actions.logOut }));
    await userEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Log out anyway" }));
    expect(await screen.findByText(strings.offline.needsConnection)).toBeInTheDocument();
    expect(await list()).toHaveLength(1);
    expect(router.state.location.pathname).toBe("/settings");
  });
});

describe("the phone's clock", () => {
  it("times sent to the server follow the server's clock, not the phone's", async () => {
    const { serverNow } = await import("../src/api/client");
    const ahead = new Date(Date.now() + 10 * 60_000);
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response("[]", {
            status: 200,
            headers: { "content-type": "application/json", date: ahead.toUTCString() },
          }),
      ),
    );
    await apiFetch("/api/tasks");
    expect(Math.abs(serverNow().getTime() - ahead.getTime())).toBeLessThan(2000);
    onlineManager.setOnline(false);
    qc.setQueryData(["tasks", 2], [task]);
    const action = renderHook(() => useTaskAction(), { wrapper });
    await act(() => action.result.current.mutateAsync({ task, action: "done", body: {} }));
    const body = (await list())[0]!.body as { at: string; seen_at: string };
    expect(Math.abs(Date.parse(body.at) - ahead.getTime())).toBeLessThan(2000);
    expect(Math.abs(Date.parse(body.seen_at) - ahead.getTime())).toBeLessThan(2000);
  });
});
