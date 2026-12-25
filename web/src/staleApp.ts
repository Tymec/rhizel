import { type Changelog, isNewer } from "@rhizel/shared";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";

const TRIED_KEY = "rz-stale-reload";

/** The server runs a release this app's bundled changelog doesn't have yet: this page is an older cached app. */
export function isStaleApp(log: Changelog, running: string): boolean {
  if (!/^\d+\.\d+\.\d+$/.test(running)) return false; // a dev build
  return log.releases.every((r) => isNewer(running, r.version));
}

type Deps = {
  sw: ServiceWorkerContainer | undefined;
  storage: Pick<Storage, "getItem" | "setItem"> | undefined;
  reload: () => void;
  /** A save in flight, a field being typed in or a form open: don't throw that away. */
  busy: () => boolean;
  waitMs: number;
  /** The page the grower is on. */
  path: () => string;
  /** How often to look again after finding the grower busy. */
  retryMs: number;
};

/** The new worker took over (true), or it failed to install or didn't in time (false). */
function takeover(sw: ServiceWorkerContainer, worker: ServiceWorker | null, waitMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    sw.addEventListener("controllerchange", () => resolve(true), { once: true });
    worker?.addEventListener("statechange", () => {
      if (worker.state === "redundant") resolve(false);
    });
    setTimeout(() => resolve(false), waitMs);
  });
}

/**
 * After a deploy the first load runs the cached app while the service worker updates in the background, so the new
 * version's "What's new" (and its fixes) would only show on the load after. Fetch the new worker, and once it has
 * taken over, reload. At most once per version in a tab, so a failed update can't loop; when the grower is saving,
 * typing or has a form open, it waits until they have moved on to another page (the reload is still just one).
 */
export async function reloadIntoNewApp(running: string, deps: Deps = defaultDeps()): Promise<void> {
  if (!deps.storage || deps.storage.getItem(TRIED_KEY) === running) return; // no storage, no loop guard: skip
  deps.storage.setItem(TRIED_KEY, running);
  const reg = deps.sw ? await deps.sw.getRegistration().catch(() => undefined) : undefined;
  await reg?.update().catch(() => undefined);
  const pending = reg?.installing ?? reg?.waiting ?? null;
  // No new worker pending: it's already in place (or there's no service worker), so a reload gets the new app.
  if (deps.sw && pending && !(await takeover(deps.sw, pending, deps.waitMs))) return;
  // Leaving a field or closing a sheet doesn't mean the page has nothing unsaved. A page just arrived at does.
  let editedOn = deps.busy() ? deps.path() : undefined;
  while (editedOn !== undefined) {
    await new Promise((r) => setTimeout(r, deps.retryMs));
    if (deps.busy()) editedOn = deps.path();
    else if (deps.path() !== editedOn) editedOn = undefined;
  }
  deps.reload();
}

/** The page reload, as an object so tests can stub it. */
export const page = { reload: () => window.location.reload() };

/** A form on the page (some are a plain `.form-surface`, a guide's is `.guide-writing`), or a sheet (every one is a `role="dialog"`): someone may be halfway through it. */
const OPEN_FORM = 'form, .form-surface, .guide-writing, [role="dialog"]';

const editing = () => {
  if (document.querySelector(OPEN_FORM)) return true;
  const el = document.activeElement;
  return el instanceof HTMLElement && (el.matches("input, textarea, select") || el.isContentEditable);
};

function session(): Storage | undefined {
  try {
    return window.sessionStorage;
  } catch {
    return undefined; // storage blocked
  }
}

const defaultDeps = (): Deps => ({
  sw: "serviceWorker" in navigator ? navigator.serviceWorker : undefined,
  storage: session(),
  reload: () => page.reload(),
  busy: editing,
  waitMs: 10_000,
  path: () => window.location.pathname,
  retryMs: 500,
});

/**
 * Reloads into the new app when this one turns out to be older than the server (see reloadIntoNewApp). Decided once,
 * on the first answer fetched after the app opened: not on a cached answer (it may be from before a rollback), and
 * not on later refetches, which could land while the grower is mid-form.
 */
export function useReloadWhenStale(log: Changelog, freshVersion: string | undefined): void {
  const qc = useQueryClient();
  const decided = useRef(false);
  useEffect(() => {
    if (decided.current || freshVersion === undefined) return;
    decided.current = true;
    if (!isStaleApp(log, freshVersion)) return;
    const deps = defaultDeps();
    void reloadIntoNewApp(freshVersion, { ...deps, busy: () => qc.isMutating() > 0 || deps.busy() }).catch(
      () => undefined,
    );
  }, [log, freshVersion, qc]);
}
