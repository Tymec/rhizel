import { ApiErrorSchema, IDEMPOTENCY_HEADER } from "@rhizel/shared";
import { onlineManager, type QueryClient } from "@tanstack/react-query";
import { useSyncExternalStore } from "react";
import { strings } from "../strings";
import { reportReachable, reportUnreachable } from "./online";
import { find, list, type OutboxEntry, remove, update } from "./outbox";

/** How often waiting entries are tried while the app is open. */
const EVERY_MS = 30_000;
/** A send that hasn't answered by then is given up on and tried later (flaky Wi-Fi can hang for minutes). */
export const SEND_TIMEOUT = { ms: 20_000, photoMs: 60_000 };
/** Server errors before an entry is shown as "didn't sync". */
const MAX_TRIES = 3;

let paused = false;
const pauseListeners = new Set<() => void>();
const setPaused = (v: boolean) => {
  paused = v;
  for (const l of pauseListeners) l();
};
/** The server said 401: the queue waits for a login. */
export const needsLogin = () => paused;
const subscribePause = (cb: () => void) => {
  pauseListeners.add(cb);
  return () => pauseListeners.delete(cb);
};
export const useNeedsLogin = () => useSyncExternalStore(subscribePause, needsLogin);

/** What the server answered for entries that synced, so an Undo right after can still delete the real row. */
const synced = new Map<string, { path: string; body: unknown }>();
export const syncedAnswer = (id: string) => synced.get(id);

function request(e: OutboxEntry): RequestInit {
  const headers = new Headers({ [IDEMPOTENCY_HEADER]: e.id, accept: "application/json" });
  const signal = AbortSignal.timeout(e.photo ? SEND_TIMEOUT.photoMs : SEND_TIMEOUT.ms);
  if (e.photo) {
    const form = new FormData();
    for (const [k, v] of Object.entries(e.body ?? {})) form.set(k, String(v));
    form.set("taken_at", e.at);
    form.set("file", new Blob([e.photo.bytes], { type: e.photo.type }), "photo.jpg");
    return { method: e.method, headers, body: form, credentials: "include", signal };
  }
  headers.set("content-type", "application/json");
  return { method: e.method, headers, body: JSON.stringify(e.body ?? {}), credentials: "include", signal };
}

async function reason(res: Response): Promise<string> {
  const parsed = ApiErrorSchema.safeParse(await res.json().catch(() => undefined));
  return parsed.success ? parsed.data.error.message : res.statusText || `HTTP ${res.status}`;
}

type Outcome = "sent" | "stop" | "next";

async function send(e: OutboxEntry): Promise<Outcome> {
  // Taken out meanwhile (an Undo, another tab): nothing to send.
  if (!(await find(e.id)) || !(await update(e.id, { state: "sending" }))) return "next";
  const init = request(e);
  let res: Response;
  try {
    res = await fetch(e.path, init);
  } catch {
    // No connection, or no answer in time: try again later with the same key.
    await update(e.id, { state: "waiting" });
    reportUnreachable();
    return "stop";
  }
  reportReachable();
  if (res.ok) {
    synced.set(e.id, { path: e.path, body: await res.json().catch(() => undefined) });
    await remove(e.id);
    return "sent";
  }
  if (res.status === 401) {
    await update(e.id, { state: "waiting" });
    setPaused(true);
    return "stop";
  }
  if (res.status === 429) {
    await update(e.id, { state: "waiting" });
    return "stop";
  }
  if (res.status >= 500) {
    // The server's trouble, not the entry's: try again later, and show it after a few tries. The rest still go.
    const tries = (e.tries ?? 0) + 1;
    await update(
      e.id,
      tries >= MAX_TRIES
        ? { state: "failed", tries, error: strings.offline.serverError(res.status) }
        : { state: "waiting", tries },
    );
    return "next";
  }
  await update(e.id, {
    state: "failed",
    error: await reason(res),
    // Only a done can be logged plainly instead; a snooze or skip on a task done since is simply moot.
    conflict: res.status === 409 && e.task && e.path.endsWith("/done") ? true : undefined,
  });
  return "next";
}

let running: Promise<void> | null = null;
let client: QueryClient | null = null;

/** Sends waiting entries one at a time, oldest first. Safe to call any time; one run at a time. */
export function flush(qc: QueryClient): Promise<void> {
  if (running) return running;
  if (paused || !onlineManager.isOnline()) return Promise.resolve();
  let done = false;
  const run = (async () => {
    try {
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
      done = true;
      running = null;
    }
  })();
  if (!done) running = run;
  return run;
}

/** Resolves once a sync in progress is over (an Undo waits for it to know whether its entry went out). */
export const idle = (): Promise<void> => running ?? Promise.resolve();

/** Waits (up to 2 s) for a sync in progress, then clears the module state (used by test teardown). */
export async function resetSender(): Promise<void> {
  let end = "done";
  if (running) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stuck = new Promise<"stuck">((r) => {
      timer = setTimeout(() => r("stuck"), 2000);
    });
    end = await Promise.race([
      running.then(
        () => "done",
        () => "done",
      ),
      stuck,
    ]);
    clearTimeout(timer);
  }
  // Cleared even when stuck, so the next test doesn't wait on the hung sync.
  running = null;
  paused = false;
  synced.clear();
  client = null;
  if (end === "stuck") throw new Error("A sync was still running 2 s after the test ended (a fetch left hanging?)");
}

/** A change made online while others wait: queue it behind them and send now. */
export function kick(): void {
  if (client) void flush(client);
}

/** After a login the paused queue goes again. */
export async function resumeAfterLogin(qc: QueryClient): Promise<void> {
  setPaused(false);
  await flush(qc);
}

/** At app start: anything cut off while sending is resent (its key makes that safe); then online and on a timer. */
export function startSender(qc: QueryClient): () => void {
  client = qc;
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
    client = null;
  };
}
