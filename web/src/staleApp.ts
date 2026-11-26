import { type Changelog, isNewer } from "@rhizel/shared";
import { useEffect } from "react";

const TRIED_KEY = "rz-stale-reload";

/** The server runs a release this app's bundled changelog doesn't have yet: this page is an older cached app. */
export function isStaleApp(log: Changelog, running: string): boolean {
  if (!/^\d+\.\d+\.\d+$/.test(running)) return false; // a dev build
  return log.releases.every((r) => isNewer(running, r.version));
}

type Deps = {
  sw: ServiceWorkerContainer | undefined;
  storage: Pick<Storage, "getItem" | "setItem">;
  reload: () => void;
  waitMs: number;
};

/**
 * After a deploy the first load runs the cached app while the service worker updates in the background, so the new
 * version's "What's new" (and its fixes) would only show on the load after. Fetch the new worker, let it take over,
 * and reload once. At most once per version in a tab, so a failed update can't loop.
 */
export async function reloadIntoNewApp(running: string, deps: Deps = defaultDeps()): Promise<void> {
  if (deps.storage.getItem(TRIED_KEY) === running) return;
  deps.storage.setItem(TRIED_KEY, running);
  const reg = await deps.sw?.getRegistration().catch(() => undefined);
  await reg?.update().catch(() => undefined);
  if (deps.sw && (reg?.installing || reg?.waiting)) {
    const sw = deps.sw;
    await new Promise<void>((resolve) => {
      sw.addEventListener("controllerchange", () => resolve(), { once: true });
      setTimeout(resolve, deps.waitMs);
    });
  }
  deps.reload();
}

/** The page reload, as an object so tests can stub it. */
export const page = { reload: () => window.location.reload() };

const defaultDeps = (): Deps => ({
  sw: "serviceWorker" in navigator ? navigator.serviceWorker : undefined,
  storage: sessionStorage,
  reload: () => page.reload(),
  waitMs: 10_000,
});

/** Reloads into the new app when this one turns out to be older than the server (see reloadIntoNewApp). */
export function useReloadWhenStale(log: Changelog, running: string | undefined): void {
  const stale = running !== undefined && isStaleApp(log, running);
  useEffect(() => {
    if (stale && running) void reloadIntoNewApp(running);
  }, [stale, running]);
}
