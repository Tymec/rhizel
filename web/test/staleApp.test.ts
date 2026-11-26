import { parseChangelog } from "@rhizel/shared";
import { describe, expect, it, vi } from "vitest";
import { isStaleApp, reloadIntoNewApp } from "../src/staleApp";

const log = parseChangelog(`# Changelog

## Coming next

## 0.2.0 — 2026-11-26

- Seeds.

## 0.1.0 — 2026-11-24

- Plants.
`);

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

const fakeSw = (reg: Partial<ServiceWorkerRegistration> | undefined) => {
  const listeners: (() => void)[] = [];
  const sw = {
    getRegistration: vi.fn(async () => reg),
    addEventListener: vi.fn((_: string, fn: () => void) => listeners.push(fn)),
  } as unknown as ServiceWorkerContainer;
  return {
    sw,
    takeOver: () => {
      for (const fn of listeners) fn();
    },
  };
};

describe("reloadIntoNewApp", () => {
  it("updates the worker and reloads at once when it's already in place", async () => {
    const update = vi.fn(async () => undefined);
    const { sw } = fakeSw({ update } as never);
    const reload = vi.fn();
    await reloadIntoNewApp("0.3.0", { sw, storage: memory(), reload, waitMs: 10_000 });
    expect(update).toHaveBeenCalled();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("waits for a new worker to take over before reloading", async () => {
    const { sw, takeOver } = fakeSw({ update: async () => undefined, installing: {} } as never);
    const reload = vi.fn();
    const done = reloadIntoNewApp("0.3.0", { sw, storage: memory(), reload, waitMs: 10_000 });
    await vi.waitFor(() => expect(sw.addEventListener).toHaveBeenCalled());
    expect(reload).not.toHaveBeenCalled();
    takeOver();
    await done;
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("reloads after the wait when the worker never takes over, and without a service worker", async () => {
    const reload = vi.fn();
    const { sw } = fakeSw({ update: async () => undefined, waiting: {} } as never);
    await reloadIntoNewApp("0.3.0", { sw, storage: memory(), reload, waitMs: 5 });
    await reloadIntoNewApp("0.3.0", { sw: undefined, storage: memory(), reload, waitMs: 5 });
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it("tries once per version in a tab, so a failed update can't loop", async () => {
    const storage = memory();
    const reload = vi.fn();
    const { sw } = fakeSw({ update: async () => Promise.reject(new Error("offline")) } as never);
    await reloadIntoNewApp("0.3.0", { sw, storage, reload, waitMs: 5 });
    await reloadIntoNewApp("0.3.0", { sw, storage, reload, waitMs: 5 });
    expect(reload).toHaveBeenCalledTimes(1);
    await reloadIntoNewApp("0.4.0", { sw, storage, reload, waitMs: 5 });
    expect(reload).toHaveBeenCalledTimes(2);
  });
});
