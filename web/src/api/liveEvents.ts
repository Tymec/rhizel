import type { LiveEvent } from "@rhizel/shared";
import type { QueryClient } from "@tanstack/react-query";
import { useEffect } from "react";

/** Waits between reconnects (design §5, builder's numbers); a good connection starts the list again. */
export const RETRY_MS = [1000, 2000, 5000, 10_000, 30_000] as const;
/** Refreshes are batched: a burst of values refetches each thing once. */
const BATCH_MS = 1000;
const POLL_MS = 5000;
/** The node list (battery, last seen) needn't follow every value. */
const NODES_EVERY_MS = 10_000;

/** The stream is up: pages don't need to poll. */
let live = false;
const setLive = (v: boolean) => {
  live = v;
};
/** For `refetchInterval`: poll every 5 s only while the stream is down (design §5). */
export const liveFallback = (): number | false => (live ? false : POLL_MS);

type LiveListener = (e: LiveEvent) => void;
const liveListeners = new Set<LiveListener>();
/** Subscribe directly to live SSE events (e.g. calibration_sample stream, WS-VER-01b trigger watch). */
export function subscribeLive(fn: LiveListener): () => void {
  liveListeners.add(fn);
  return () => {
    liveListeners.delete(fn);
  };
}

/**
 * One EventSource on GET /api/events for the whole app. Each event invalidates the queries that show it, batched
 * to once a second; while it's down, pages poll as before.
 */
export class LiveConnection {
  private source: EventSource | null = null;
  private retry = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private flushTimer: ReturnType<typeof setTimeout> | undefined;
  private pending = new Map<string, readonly unknown[]>();
  private stopped = true;
  private nodesAt = 0;

  constructor(
    private readonly qc: QueryClient,
    private readonly Source: typeof EventSource = globalThis.EventSource,
  ) {}

  start(): void {
    if (!this.stopped || !this.Source) return;
    this.stopped = false;
    this.connect();
  }

  stop(): void {
    this.stopped = true;
    clearTimeout(this.timer);
    clearTimeout(this.flushTimer);
    this.flushTimer = undefined;
    this.pending.clear();
    this.retry = 0;
    this.source?.close();
    this.source = null;
    setLive(false);
  }

  private connect(): void {
    const s = new this.Source("/api/events", { withCredentials: true });
    this.source = s;
    s.onopen = () => {
      this.retry = 0;
      setLive(true);
    };
    s.onmessage = (e) => {
      try {
        this.handle(JSON.parse(e.data) as LiveEvent);
      } catch {
        /* a line we don't know: ignore */
      }
    };
    s.onerror = () => {
      s.close();
      if (this.source === s) this.source = null;
      setLive(false);
      if (this.stopped) return;
      const wait = RETRY_MS[Math.min(this.retry, RETRY_MS.length - 1)]!;
      this.retry++;
      this.timer = setTimeout(() => this.connect(), wait);
    };
  }

  private refresh(key: readonly unknown[]): void {
    this.pending.set(JSON.stringify(key), key);
    this.flushTimer ??= setTimeout(() => {
      this.flushTimer = undefined;
      const keys = [...this.pending.values()];
      this.pending.clear();
      // Values only move the 24 h charts; longer ranges are averages that change slowly.
      for (const queryKey of keys)
        void this.qc.invalidateQueries(
          queryKey[0] === "series" ? { queryKey, predicate: (q) => q.queryKey.at(-1) === "24h" } : { queryKey },
        );
    }, BATCH_MS);
  }

  private handle(e: LiveEvent): void {
    for (const fn of liveListeners) fn(e);
    switch (e.type) {
      case "sample":
        for (const id of e.system_ids) {
          this.refresh(["care", "latest", "system", id]);
          this.refresh(["series", "system", id]);
        }
        if (Date.now() - this.nodesAt >= NODES_EVERY_MS) {
          this.nodesAt = Date.now();
          this.refresh(["nodes"]);
        }
        this.refresh(["series", "node", e.node_id]);
        return;
      case "alert":
        this.refresh(["alerts"]);
        this.refresh(["safety"]);
        for (const id of e.system_ids) this.refresh(["systems", "one", id, "timeline"]);
        return;
      case "task":
        this.refresh(["tasks"]);
        this.refresh(["care"]);
        return;
      case "guide":
        this.refresh(["guides"]);
        return;
      case "node":
        this.refresh(["nodes"]);
        this.refresh(["safety"]);
        return;
      case "safety":
        this.refresh(["safety"]);
        this.refresh(["nodes"]);
        this.refresh(["alerts"]);
        return;
    }
  }
}

/**
 * A page the browser keeps for Back and Forward would hold its stream open, and over plain HTTP a browser has only
 * six connections per site, so a few kept pages stall the next load. Let go while hidden, catch up when shown again.
 */
export function followPage(c: LiveConnection, qc: QueryClient): () => void {
  const hide = () => c.stop();
  const show = (e: PageTransitionEvent) => {
    if (!e.persisted) return;
    c.start();
    void qc.invalidateQueries();
  };
  window.addEventListener("pagehide", hide);
  window.addEventListener("pageshow", show);
  return () => {
    window.removeEventListener("pagehide", hide);
    window.removeEventListener("pageshow", show);
  };
}

/** Mounted once, when logged in. */
export function useLiveEvents(qc: QueryClient, enabled: boolean): void {
  useEffect(() => {
    if (!enabled) return;
    const c = new LiveConnection(qc);
    c.start();
    const unfollow = followPage(c, qc);
    return () => {
      unfollow();
      c.stop();
    };
  }, [qc, enabled]);
}
