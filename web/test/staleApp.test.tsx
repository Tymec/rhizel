import { parseChangelog } from "@rhizel/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isStaleApp, page, reloadIntoNewApp, useReloadWhenStale } from "../src/staleApp";
import { trackClient } from "./render";

const log = parseChangelog(`# Changelog

## Coming next

## 0.2.0 — 2026-11-26

- Seeds.

## 0.1.0 — 2026-11-24

- Plants.
`);

afterEach(() => {
  vi.restoreAllMocks();
  sessionStorage.clear();
});

describe("isStaleApp", () => {
  it("only when the server runs a release newer than every one this app knows", () => {
    expect(isStaleApp(log, "0.3.0")).toBe(true);
    expect(isStaleApp(log, "0.2.0")).toBe(false);
    expect(isStaleApp(log, "0.1.0")).toBe(false); // an older server: not this app's problem
    expect(isStaleApp(log, "dev")).toBe(false);
  });
});

const memory = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
};

type Listener = () => void;
const fakeWorker = () => {
  const listeners: Listener[] = [];
  const w = { state: "installing", addEventListener: (_: string, fn: Listener) => listeners.push(fn) };
  return {
    worker: w as unknown as ServiceWorker,
    fail: () => {
      w.state = "redundant";
      for (const fn of listeners) fn();
    },
  };
};
const fakeSw = (reg: Partial<ServiceWorkerRegistration> | undefined) => {
  const listeners: Listener[] = [];
  const sw = {
    getRegistration: vi.fn(async () => reg),
    addEventListener: vi.fn((_: string, fn: Listener) => listeners.push(fn)),
  } as unknown as ServiceWorkerContainer;
  return {
    sw,
    takeOver: () => {
      for (const fn of listeners) fn();
    },
  };
};
const deps = (over: Partial<Parameters<typeof reloadIntoNewApp>[1]> = {}) => ({
  sw: undefined,
  storage: memory(),
  reload: vi.fn(),
  busy: () => false,
  waitMs: 10_000,
  path: () => "/",
  retryMs: 5,
  ...over,
});

describe("reloadIntoNewApp", () => {
  it("updates the worker and reloads at once when the new one is already in place", async () => {
    const update = vi.fn(async () => undefined);
    const d = deps({ sw: fakeSw({ update } as never).sw });
    await reloadIntoNewApp("0.3.0", d);
    expect(update).toHaveBeenCalled();
    expect(d.reload).toHaveBeenCalledTimes(1);
  });

  it("waits for a new worker to take over before reloading", async () => {
    const { sw, takeOver } = fakeSw({ update: async () => undefined, installing: fakeWorker().worker } as never);
    const d = deps({ sw });
    const done = reloadIntoNewApp("0.3.0", d);
    await vi.waitFor(() => expect(sw.addEventListener).toHaveBeenCalled());
    expect(d.reload).not.toHaveBeenCalled();
    takeOver();
    await done;
    expect(d.reload).toHaveBeenCalledTimes(1);
  });

  it("doesn't reload into the same old app: the new worker failed, or didn't take over in time", async () => {
    const { worker, fail } = fakeWorker();
    const failed = deps({ sw: fakeSw({ update: async () => undefined, installing: worker } as never).sw });
    const done = reloadIntoNewApp("0.3.0", failed);
    await vi.waitFor(() => expect(failed.sw!.addEventListener).toHaveBeenCalled());
    fail();
    await done;
    const slow = deps({
      sw: fakeSw({ update: async () => undefined, waiting: fakeWorker().worker } as never).sw,
      waitMs: 5,
    });
    await reloadIntoNewApp("0.3.0", slow);
    expect(failed.reload).not.toHaveBeenCalled();
    expect(slow.reload).not.toHaveBeenCalled();
  });

  it("reloads without a service worker; never without storage for its loop guard", async () => {
    const plain = deps();
    await reloadIntoNewApp("0.3.0", plain);
    expect(plain.reload).toHaveBeenCalledTimes(1);
    const noStorage = deps({ storage: undefined });
    await reloadIntoNewApp("0.3.0", noStorage);
    expect(noStorage.reload).not.toHaveBeenCalled();
  });

  it("waits while busy and reloads once, on the next quiet page", async () => {
    let busy = true;
    let path = "/plants/new";
    const d = deps({ busy: () => busy, path: () => path });
    const done = reloadIntoNewApp("0.3.0", d);
    await new Promise((r) => setTimeout(r, 30));
    expect(d.reload).not.toHaveBeenCalled();
    busy = false; // left the field, but the page may still hold what was typed
    await new Promise((r) => setTimeout(r, 30));
    expect(d.reload).not.toHaveBeenCalled();
    path = "/systems/new"; // another form, already being filled in
    busy = true;
    await new Promise((r) => setTimeout(r, 30));
    busy = false;
    await new Promise((r) => setTimeout(r, 30));
    expect(d.reload).not.toHaveBeenCalled();
    path = "/";
    await done;
    expect(d.reload).toHaveBeenCalledTimes(1);
    await reloadIntoNewApp("0.3.0", d); // the once-per-version guard still holds
    expect(d.reload).toHaveBeenCalledTimes(1);
  });

  it("tries once per version in a tab, so a failed update can't loop", async () => {
    const d = deps({ sw: fakeSw({ update: async () => Promise.reject(new Error("offline")) } as never).sw });
    await reloadIntoNewApp("0.3.0", d);
    await reloadIntoNewApp("0.3.0", d);
    expect(d.reload).toHaveBeenCalledTimes(1);
    await reloadIntoNewApp("0.4.0", d);
    expect(d.reload).toHaveBeenCalledTimes(2);
  });
});

describe("useReloadWhenStale", () => {
  let qc: QueryClient;
  beforeEach(() => {
    qc = trackClient(new QueryClient());
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  );

  it("decides once, on the first fresh answer: not before it, and not on later ones", async () => {
    const reload = vi.spyOn(page, "reload").mockImplementation(() => {});
    const { rerender } = renderHook(({ v }: { v: string | undefined }) => useReloadWhenStale(log, v), {
      wrapper,
      initialProps: { v: undefined as string | undefined },
    });
    expect(reload).not.toHaveBeenCalled();
    rerender({ v: "0.2.0" }); // the first fresh answer: up to date
    rerender({ v: "0.3.0" }); // a later refetch (window focus) after a deploy
    await new Promise((r) => setTimeout(r, 20));
    expect(reload).not.toHaveBeenCalled();
  });

  it.each(["sheet", "form", "form-surface"])(
    "holds the reload while a %s is open, then reloads on the next page",
    async (kind) => {
      const reload = vi.spyOn(page, "reload").mockImplementation(() => {});
      vi.useFakeTimers();
      try {
        const sheet = document.createElement(kind === "form" ? "form" : "div");
        if (kind === "sheet") sheet.setAttribute("role", "dialog");
        if (kind === "form-surface") sheet.className = kind;
        document.body.append(sheet);
        renderHook(() => useReloadWhenStale(log, "0.3.0"), { wrapper });
        await vi.advanceTimersByTimeAsync(5000);
        expect(reload).not.toHaveBeenCalled();
        sheet.remove();
        await vi.advanceTimersByTimeAsync(1500);
        expect(reload).not.toHaveBeenCalled();
        window.history.pushState(null, "", "/elsewhere");
        await vi.advanceTimersByTimeAsync(1500);
        expect(reload).toHaveBeenCalledTimes(1);
        await vi.advanceTimersByTimeAsync(5000);
        expect(reload).toHaveBeenCalledTimes(1);
      } finally {
        window.history.pushState(null, "", "/");
        vi.useRealTimers();
      }
    },
  );

  it("reloads when the first fresh answer is a newer release", async () => {
    const reload = vi.spyOn(page, "reload").mockImplementation(() => {});
    renderHook(() => useReloadWhenStale(log, "0.3.0"), { wrapper });
    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
  });
});
