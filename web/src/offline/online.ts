import { onlineManager } from "@tanstack/react-query";
import { useSyncExternalStore } from "react";

/** How often an unreachable server is asked again while the browser says it's online. */
const PROBE_MS = 15_000;
let probing: ReturnType<typeof setInterval> | null = null;

/**
 * The browser thinks it's online but the server didn't answer (a dead Wi-Fi in the grow room): treat it as offline
 * and ask /api/health until it answers.
 */
export function reportUnreachable(): void {
  if (!onlineManager.isOnline() && probing) return;
  onlineManager.setOnline(false);
  if (probing) return;
  probing = setInterval(async () => {
    try {
      const res = await fetch("/api/health", { cache: "no-store" });
      if (res.ok) reportReachable();
    } catch {
      // still unreachable
    }
  }, PROBE_MS);
}

export function reportReachable(): void {
  if (probing) clearInterval(probing);
  probing = null;
  onlineManager.setOnline(true);
}

const subscribeOnline = (cb: () => void) => onlineManager.subscribe(cb);
const isOnline = () => onlineManager.isOnline();
export const useOnline = () => useSyncExternalStore(subscribeOnline, isOnline);
