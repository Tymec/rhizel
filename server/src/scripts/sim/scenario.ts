import { isMap, isSeq, LineCounter, parseDocument } from "yaml";
import type { SimApi } from "./api.js";

/** `30s`, `10m`, `2h`, `1d` → seconds. */
export function parseDuration(text: string): number {
  const m = /^(\d+(?:\.\d+)?)(s|m|h|d)$/.exec(text.trim());
  if (!m) throw new Error(`"${text}" isn't a duration: use 30s, 10m, 2h or 1d`);
  return Math.round(Number(m[1]) * { s: 1, m: 60, h: 3600, d: 86_400 }[m[2] as "s"]);
}

const ACTIONS = ["set", "drift", "drop", "offline", "online", "wake", "press", "raw", "reset"] as const;
export type Action = (typeof ACTIONS)[number];
export type Step = { at: number; node: string; action: Action; body: Record<string, unknown> };

/** `true` / `false` / a number. */
export function parseValue(text: string): number | boolean {
  if (text === "true" || text === "false") return text === "true";
  const n = Number(text);
  if (text.trim() === "" || !Number.isFinite(n)) throw new Error(`"${text}" isn't a number, true or false`);
  return n;
}

/** The request body each action takes (shared with the command line). */
export function bodyFor(action: Action, o: Record<string, unknown>): Record<string, unknown> {
  const forS = o.for !== undefined ? { for_s: parseDuration(String(o.for)) } : {};
  const need = (k: string) => {
    if (o[k] === undefined) throw new Error(`${action} needs ${k}`);
    return o[k];
  };
  switch (action) {
    case "set":
      return {
        entity: need("entity"),
        value: typeof o.value === "string" ? parseValue(o.value) : need("value"),
        ...forS,
        ...(o.quality !== undefined && { quality: o.quality }),
      };
    case "drift":
      return { entity: need("entity"), per_hour: Number(need("per_hour")) };
    case "drop":
      return { entity: need("entity"), ...forS };
    case "offline":
      return forS;
    case "raw":
      return { suffix: need("suffix"), payload: String(need("payload")) };
    default:
      return {};
  }
}

/**
 * A scenario file: a YAML list of steps, `{ at: "+5m", do: set, entity: water_temp, value: 50, for: 10m }`. `node`
 * defaults to the first node named on the command line (`$1`, `$2` pick one). Times are from the start, in order.
 */
export function parseScenario(text: string, args: string[]): Step[] {
  const lines = new LineCounter();
  const doc = parseDocument(text, { lineCounter: lines });
  if (doc.errors.length) throw new Error(`Not YAML: ${doc.errors[0]!.message}`);
  if (!isSeq(doc.contents)) throw new Error("A scenario is a list of steps");
  let last = 0;
  return doc.contents.items.map((item) => {
    const line = lines.linePos(item.range?.[0] ?? 0).line;
    const fail = (why: string) => new Error(`line ${line}: ${why}`);
    if (!isMap(item)) throw fail("a step is { at, do, … }");
    const o = item.toJSON() as Record<string, unknown>;
    const at = /^\+(.+)$/.exec(String(o.at ?? ""));
    if (!at) throw fail(`at must look like "+5m", not "${o.at}"`);
    let seconds: number;
    let action: Action;
    try {
      seconds = parseDuration(at[1]!);
    } catch (e) {
      throw fail((e as Error).message);
    }
    if (seconds < last) throw fail("steps must be in time order");
    last = seconds;
    if (!ACTIONS.includes(o.do as Action)) throw fail(`unknown action "${o.do}" (${ACTIONS.join(", ")})`);
    action = o.do as Action;
    const ref = String(o.node ?? "$1");
    const node = ref.startsWith("$") ? args[Number(ref.slice(1)) - 1] : ref;
    if (!node) throw fail("which node? Name it on the command line: pnpm sim run <file> <node>");
    try {
      return { at: seconds, node, action, body: bodyFor(action, o) };
    } catch (e) {
      throw fail((e as Error).message);
    }
  });
}

/** Runs the steps at their times; returns the nodes it changed, so they can be reset when it's stopped. */
export async function runScenario(
  steps: Step[],
  api: SimApi,
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
  log: (s: string) => void = () => {},
): Promise<Set<string>> {
  const touched = new Set<string>();
  let elapsed = 0;
  for (const s of steps) {
    if (s.at > elapsed) await sleep((s.at - elapsed) * 1000);
    elapsed = s.at;
    touched.add(s.node);
    await api.call(s.node, s.action, s.body);
    log(`+${s.at}s ${s.node} ${s.action} ${JSON.stringify(s.body)}`);
  }
  return touched;
}
