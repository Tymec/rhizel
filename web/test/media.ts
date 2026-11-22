import { WIDE_QUERY } from "../src/useWide";

type Listener = (e: { matches: boolean }) => void;
const listeners = new Map<string, Set<Listener>>();
let state: Record<string, boolean> = {};

/** Replaces window.matchMedia with a stub answering from `matches`; fires change listeners. */
export function setMedia(matches: Record<string, boolean>): void {
  state = matches;
  window.matchMedia = ((query: string) => ({
    get matches() {
      return Boolean(state[query]);
    },
    media: query,
    onchange: null,
    addEventListener: (_: string, l: Listener) => {
      if (!listeners.has(query)) listeners.set(query, new Set());
      listeners.get(query)!.add(l);
    },
    removeEventListener: (_: string, l: Listener) => listeners.get(query)?.delete(l),
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => true,
  })) as unknown as typeof window.matchMedia;
  for (const [q, ls] of listeners) for (const l of ls) l({ matches: Boolean(state[q]) });
}

export const setWide = (on: boolean) => setMedia({ ...state, [WIDE_QUERY]: on });
