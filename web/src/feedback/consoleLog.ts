import { FEEDBACK_LIMITS, type FeedbackContext } from "@rhizel/shared";

type Entry = FeedbackContext["console"][number];

let entries: Entry[] = [];
let stopCurrent: (() => void) | null = null;
let busy = false;

function show(v: unknown): string {
  try {
    if (v instanceof Error) {
      const stack = (v.stack ?? "").split("\n").slice(1, 4).join("\n");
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
    const message = parts.map(show).join(" ").slice(0, FEEDBACK_LIMITS.consoleMessage);
    entries.push({ at: new Date().toISOString(), level, message });
    if (entries.length > FEEDBACK_LIMITS.consoleEntries) entries = entries.slice(-FEEDBACK_LIMITS.consoleEntries);
  } finally {
    busy = false;
  }
}

/** Keeps the last console errors and warnings (and uncaught errors) for the feedback context. */
export function startConsoleLog(): () => void {
  if (stopCurrent) return stopCurrent;
  const origError = console.error;
  const origWarn = console.warn;
  console.error = (...args: unknown[]) => {
    record("error", args);
    origError.apply(console, args);
  };
  console.warn = (...args: unknown[]) => {
    record("warn", args);
    origWarn.apply(console, args);
  };
  const onError = (e: ErrorEvent) => record("error", [e.error ?? e.message]);
  const onRejection = (e: Event) => record("error", ["Unhandled rejection:", (e as PromiseRejectionEvent).reason]);
  window.addEventListener("error", onError);
  window.addEventListener("unhandledrejection", onRejection);
  const stop = () => {
    console.error = origError;
    console.warn = origWarn;
    window.removeEventListener("error", onError);
    window.removeEventListener("unhandledrejection", onRejection);
    stopCurrent = null;
  };
  stopCurrent = stop;
  return stop;
}

export function recentConsole(): FeedbackContext["console"] {
  return entries.map((e) => ({ ...e }));
}
