import { FEEDBACK_LIMITS, type FeedbackContext } from "@rhizel/shared";

type Entry = FeedbackContext["console"][number];

let entries: Entry[] = [];
let stopCurrent: (() => void) | null = null;
let busy = false;

function show(v: unknown): string {
  return cap(showRaw(v));
}

/** The first `max` UTF-16 units, one fewer when the cut would split a surrogate pair (an emoji, say). */
export function cut(s: string, max: number): string {
  if (s.length <= max) return s;
  const end = max > 0 && /[\uD800-\uDBFF]/.test(s[max - 1]!) && /[\uDC00-\uDFFF]/.test(s[max]!) ? max - 1 : max;
  return s.slice(0, end);
}

function cap(s: string): string {
  return cut(s, FEEDBACK_LIMITS.consoleMessage);
}

const STOP = Symbol("stop");

/** A value that isn't walked into, as JSON: an object here is one already on the path (a cycle). */
function scalar(x: unknown, max: number): string {
  if (typeof x === "string") return JSON.stringify(cut(x, max));
  if (typeof x === "number" || typeof x === "boolean") return JSON.stringify(x);
  if (typeof x === "bigint") return String(x);
  if (typeof x === "object" && x !== null) return '"[Circular]"';
  return "null";
}

/**
 * JSON for the log, cut at `max` characters: it stops walking there, so a huge object costs no more than a small
 * one. A cycle shows as "[Circular]".
 */
function boundedJson(v: unknown, max: number): string {
  let out = "";
  const seen = new Set<object>();
  const put = (s: string) => {
    out += s;
    if (out.length >= max) throw STOP;
  };
  const walk = (x: unknown): void => {
    if (typeof x === "object" && x !== null && typeof (x as { toJSON?: unknown }).toJSON === "function")
      x = (x as { toJSON: () => unknown }).toJSON();
    if (typeof x !== "object" || x === null || seen.has(x)) {
      put(scalar(x, max));
      return;
    }
    seen.add(x);
    if (Array.isArray(x)) {
      put("[");
      for (let i = 0; i < x.length; i++) {
        if (i) put(",");
        walk(x[i]);
      }
      put("]");
    } else {
      put("{");
      let first = true;
      for (const k in x) {
        if (!Object.hasOwn(x, k)) continue;
        const val = (x as Record<string, unknown>)[k];
        if (val === undefined || typeof val === "function" || typeof val === "symbol") continue;
        put(`${first ? "" : ","}${JSON.stringify(k)}:`);
        first = false;
        walk(val);
      }
      put("}");
    }
    seen.delete(x);
  };
  try {
    walk(v);
  } catch (err) {
    if (err !== STOP) throw err;
  }
  return cut(out, max);
}

function showRaw(v: unknown): string {
  try {
    if (v instanceof Error) {
      // V8 opens the stack with the "name: message" header (the message may span lines); Firefox and Safari start
      // straight on the frames.
      const head = v.message ? `${v.name}: ${v.message}` : v.name;
      const stack = v.stack ?? "";
      // Only a whole header line: "Error" must not eat the start of a frame like "ErrorBoundary@…".
      const hasHead = stack.startsWith(head) && (stack.length === head.length || stack[head.length] === "\n");
      const rest = hasHead ? stack.slice(head.length) : stack;
      const frames = rest.split("\n").filter(Boolean).slice(0, 3).join("\n");
      return `${head}${frames ? `\n${frames}` : ""}`;
    }
    if (typeof v === "string") return v;
    if (typeof v === "object" && v !== null) return boundedJson(v, FEEDBACK_LIMITS.consoleMessage);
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
