import { ApiErrorSchema, IDEMPOTENCY_HEADER } from "@rhizel/shared";
import { onlineManager, type QueryClient } from "@tanstack/react-query";
import { useSyncExternalStore } from "react";
import { strings } from "../strings";
import { reportReachable, reportUnreachable } from "./online";
import { list, type OutboxEntry, remove, update } from "./outbox";

/** How often waiting entries are tried while the app is open. */
const EVERY_MS = 30_000;

let paused = false;
const pauseListeners = new Set<() => void>();
const setPaused = (v: boolean) => {
  paused = v;
  for (const l of pauseListeners) l();
};
/** The server said 401: the queue waits for a login. */
export const needsLogin = () => paused;
export const useNeedsLogin = () =>
  useSyncExternalStore(
    (cb) => {
      pauseListeners.add(cb);
      return () => pauseListeners.delete(cb);
    },
    () => paused,
  );

function request(e: OutboxEntry): RequestInit {
  const headers = new Headers({ [IDEMPOTENCY_HEADER]: e.id, accept: "application/json" });
  if (e.photo) {
    const form = new FormData();
    for (const [k, v] of Object.entries(e.body ?? {})) form.set(k, String(v));
    form.set("taken_at", e.at);
    form.set("file", new Blob([e.photo.bytes], { type: e.photo.type }), "photo.jpg");
    return { method: e.method, headers, body: form, credentials: "include" };
  }
  headers.set("content-type", "application/json");
  return { method: e.method, headers, body: JSON.stringify(e.body ?? {}), credentials: "include" };
}

async function reason(res: Response): Promise<string> {
  const parsed = ApiErrorSchema.safeParse(await res.json().catch(() => undefined));
  return parsed.success ? parsed.data.error.message : res.statusText || `HTTP ${res.status}`;
}

type Outcome = "sent" | "stop" | "next";

async function send(e: OutboxEntry): Promise<Outcome> {
  await update(e.id, { state: "sending" });
  const init = request(e);
  let res: Response;
  try {
    res = await fetch(e.path, init);
  } catch {
    // No connection: try again later with the same key.
    await update(e.id, { state: "waiting" });
    reportUnreachable();
    return "stop";
  }
  reportReachable();
  if (res.ok) {
    await remove(e.id);
    return "sent";
  }
  if (res.status === 401) {
    await update(e.id, { state: "waiting" });
    setPaused(true);
    return "stop";
  }
  if (res.status >= 500) {
    // The server's trouble, not the entry's: keep it and try later.
    await update(e.id, { state: "waiting" });
    return "stop";
  }
  await update(e.id, {
    state: "failed",
    error: await reason(res),
    conflict: res.status === 409 && e.task ? true : undefined,
  });
  return "next";
}

let running: Promise<void> | null = null;

/** Sends waiting entries one at a time, oldest first. Safe to call any time; one run at a time. */
export function flush(qc: QueryClient): Promise<void> {
  running ??= (async () => {
    try {
      if (paused || !onlineManager.isOnline()) return;
      let sentAny = false;
      for (const e of await list()) {
        if (e.state === "failed") continue;
        if (e.after) {
          const first = (await list()).find((x) => x.id === e.after);
          if (first?.state === "failed") {
            await update(e.id, { state: "failed", error: strings.offline.noteFailed });
            continue;
          }
          if (first) continue; // its note hasn't gone yet
        }
        const r = await send(e);
        if (r === "sent") sentAny = true;
        if (r === "stop") break;
      }
      if (sentAny) await qc.invalidateQueries();
    } finally {
      running = null;
    }
  })();
  return running;
}

/** After a login the paused queue goes again. */
export async function resumeAfterLogin(qc: QueryClient): Promise<void> {
  setPaused(false);
  await flush(qc);
}

/** At app start: anything cut off while sending is resent (its key makes that safe); then online and on a timer. */
export function startSender(qc: QueryClient): () => void {
  const wake = () => void flush(qc);
  void (async () => {
    for (const e of await list()) if (e.state === "sending") await update(e.id, { state: "waiting" });
    wake();
  })();
  const unsub = onlineManager.subscribe((online) => online && wake());
  const timer = setInterval(wake, EVERY_MS);
  return () => {
    unsub();
    clearInterval(timer);
  };
}
