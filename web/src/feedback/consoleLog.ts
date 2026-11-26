import { FEEDBACK_LIMITS, type FeedbackContext } from "@rhizel/shared";

type Entry = FeedbackContext["console"][number];

let entries: Entry[] = [];
let stopCurrent: (() => void) | null = null;
let busy = false;

function show(v: unknown): string {
  return cap(showRaw(v));
}

function cap(s: string): string {
  return s.slice(0, FEEDBACK_LIMITS.consoleMessage);
}

function showRaw(v: unknown): string {
  try {
    if (v instanceof Error) {
      const lines = (v.stack ?? "").split("\n");
      // V8 opens the stack with the "name: message" header; Firefox and Safari start straight on the frames.
      const frames = lines[0]?.startsWith(`${v.name}: ${v.message}`) ? lines.slice(1, 4) : lines.slice(0, 3);
      const stack = frames.join("\n");
      return `${v.name}: ${v.message}${stack ? `\n${stack}` : ""}`;
    }
    if (typeof v === "string") return v;
    if (typeof v === "object" && v !== null) return JSON.stringify(v) ?? String(v);
    return String(v);
  } catch {
    try {
      return Object.prototype.toString.call(v);
    } catch {
      return "[unprintable]";
    }
  }
}

function record(level: Entry["level"], parts: unknown[]): void {
  if (busy) return;
  busy = true;
  try {
    const message = cap(parts.map(show).join(" "));
    entries.push({ at: new Date().toISOString(), level, message });
    if (entries.length > FEEDBACK_LIMITS.consoleEntries) entries = entries.slice(-FEEDBACK_LIMITS.consoleEntries);
  } finally {
    busy = false;
  }
}

/**
 * Keeps the last console errors and warnings (and uncaught errors) for the feedback context. Stopping restores the
 * console and clears the buffer, so old errors don't come back when developer mode is switched off and on.
 */
export function startConsoleLog(): () => void {
  if (stopCurrent) return stopCurrent;
  const origError = console.error;
  const origWarn = console.warn;
  let live = true;
  const wrapError = (...args: unknown[]) => {
    if (live) record("error", args);
    origError.apply(console, args);
  };
  const wrapWarn = (...args: unknown[]) => {
    if (live) record("warn", args);
    origWarn.apply(console, args);
  };
  console.error = wrapError;
  console.warn = wrapWarn;
  const onError = (e: ErrorEvent) => {
    const what = e.error ?? e.message;
    if (what) record("error", [what]);
  };
  const onRejection = (e: Event) => record("error", ["Unhandled rejection:", (e as PromiseRejectionEvent).reason]);
  window.addEventListener("error", onError);
  window.addEventListener("unhandledrejection", onRejection);
  const stop = () => {
    if (stopCurrent !== stop) return;
    live = false;
    // Someone may have wrapped over us; then ours stays in the chain, passing straight through.
    if (console.error === wrapError) console.error = origError;
    if (console.warn === wrapWarn) console.warn = origWarn;
    window.removeEventListener("error", onError);
    window.removeEventListener("unhandledrejection", onRejection);
    entries = [];
    stopCurrent = null;
  };
  stopCurrent = stop;
  return stop;
}

export function recentConsole(): FeedbackContext["console"] {
  return entries.map((e) => ({ ...e }));
}
