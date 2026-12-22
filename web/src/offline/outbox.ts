import type { TimelineEvent } from "@rhizel/shared";
import { clear, createStore, del, entries, get, update as idbUpdate, set } from "idb-keyval";
import { useSyncExternalStore } from "react";

/** A change made offline, waiting on the phone (design: offline queue). Its id is also the idempotency key. */
export type OutboxEntry = {
  id: string;
  method: "POST";
  path: string;
  /** JSON body, or a photo upload's fields (the file is `photo`). */
  body?: Record<string, unknown>;
  /** The photo's bytes: kept as bytes, which every browser's IndexedDB stores (Blobs aren't always). */
  photo?: { bytes: ArrayBuffer; type: string };
  /** When the grower did it. */
  at: string;
  /** What the list shows: "Top up · DWC tote A". */
  label: string;
  /** A task action: its kind, scope and text, so a "done since" conflict can still be logged plainly. */
  task?: { kind: string; scope_type: string; scope_id: string; note?: string };
  /** Sent only after this entry (a photo on a note made offline). */
  after?: string;
  /** Kept off the task lists while it waits (a task done, snoozed or skipped offline). */
  hides?: string | string[];
  /** Shown on this timeline while it waits, marked "waiting to sync". */
  placeholder?: { key: readonly unknown[]; event: TimelineEvent };
  state: "waiting" | "sending" | "failed";
  error?: string;
  /** The server said the task was done since: offer "Log it anyway". */
  conflict?: boolean;
  /** Server errors so far (it fails for good after a few). */
  tries?: number;
  created_at: string;
};
export type NewEntry = Omit<OutboxEntry, "state" | "created_at" | "photo"> &
  Partial<Pick<OutboxEntry, "state">> & { photo?: Blob };

const store = createStore("rhizel-outbox", "entries");
/** Other tabs of the app on this phone hear about changes, so their counts stay right. */
const channel = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel("rhizel-outbox");

let snapshot: OutboxEntry[] = [];
const listeners = new Set<() => void>();
let seq = 0;

/** What a render depends on; the snapshot is replaced only when this changes, so React isn't told about no-ops. */
const signature = (list: OutboxEntry[]) =>
  JSON.stringify(list.map((e) => [e.id, e.state, e.error, e.conflict, e.tries, e.label]));

async function refresh(): Promise<OutboxEntry[]> {
  const all = (await entries<string, OutboxEntry>(store)).map(([, e]) => e);
  const next = all.sort((a, b) => a.created_at.localeCompare(b.created_at));
  if (signature(next) !== signature(snapshot)) {
    snapshot = next;
    for (const l of listeners) l();
  } else snapshot.splice(0, snapshot.length, ...next);
  return next;
}
async function changed(): Promise<OutboxEntry[]> {
  channel?.postMessage("changed");
  return refresh();
}
channel?.addEventListener("message", () => void refresh());

/** Oldest first. */
export const list = (): Promise<OutboxEntry[]> => refresh();
/** The last list read, without waiting. */
export const current = (): OutboxEntry[] => snapshot;
export const find = (id: string): Promise<OutboxEntry | undefined> => get<OutboxEntry>(id, store);

export async function enqueue(e: NewEntry): Promise<OutboxEntry> {
  // A counter keeps the order of two entries made in the same millisecond.
  const created_at = `${new Date().toISOString()}#${String(seq++).padStart(6, "0")}`;
  const { photo, ...rest } = e;
  const full: OutboxEntry = {
    state: "waiting",
    ...rest,
    ...(photo ? { photo: { bytes: await photo.arrayBuffer(), type: photo.type || "image/jpeg" } } : {}),
    created_at,
  };
  await set(full.id, full, store);
  await changed();
  return full;
}

/** Changes an entry in one IndexedDB transaction; one removed meanwhile (an Undo, another tab) stays removed. */
export async function update(id: string, patch: Partial<OutboxEntry>): Promise<boolean> {
  let found = false;
  await idbUpdate<OutboxEntry | undefined>(
    id,
    (e) => {
      found = !!e;
      return e ? { ...e, ...patch } : undefined;
    },
    store,
  );
  if (!found) await del(id, store);
  await changed();
  return found;
}

/** Takes an entry out; returns it as it was (undefined when it was already gone). */
export async function remove(id: string): Promise<OutboxEntry | undefined> {
  const was = await get<OutboxEntry>(id, store);
  await del(id, store);
  await changed();
  return was;
}

export async function clearOutbox(): Promise<void> {
  await clear(store);
  await changed();
}

/** Called on every change in this tab and the others. */
export function onOutboxChange(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** One subscribe function for every component: a new one per render would make React subscribe again each time. */
function subscribe(cb: () => void): () => void {
  listeners.add(cb);
  if (listeners.size === 1) void refresh();
  return () => listeners.delete(cb);
}
const getSnapshot = () => snapshot;

/** The outbox, live. */
export const useOutbox = (): OutboxEntry[] => useSyncExternalStore(subscribe, getSnapshot);
