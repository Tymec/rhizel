import { clear, createStore, del, entries, get, set } from "idb-keyval";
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
  /** A task action: its kind and scope, so a "done since" conflict can still be logged plainly. */
  task?: { kind: string; scope_type: string; scope_id: string };
  /** Sent only after this entry (a photo on a note made offline). */
  after?: string;
  state: "waiting" | "sending" | "failed";
  error?: string;
  /** The server said the task was done since: offer "Log it anyway". */
  conflict?: boolean;
  created_at: string;
};
export type NewEntry = Omit<OutboxEntry, "state" | "created_at" | "photo"> &
  Partial<Pick<OutboxEntry, "state">> & { photo?: Blob };

const store = createStore("rhizel-outbox", "entries");

let snapshot: OutboxEntry[] = [];
const listeners = new Set<() => void>();
let seq = 0;

async function refresh(): Promise<OutboxEntry[]> {
  const all = (await entries<string, OutboxEntry>(store)).map(([, e]) => e);
  snapshot = all.sort((a, b) => a.created_at.localeCompare(b.created_at));
  for (const l of listeners) l();
  return snapshot;
}

/** Oldest first. */
export const list = (): Promise<OutboxEntry[]> => refresh();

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
  await refresh();
  return full;
}

export async function update(id: string, patch: Partial<OutboxEntry>): Promise<void> {
  const e = await get<OutboxEntry>(id, store);
  if (!e) return;
  await set(id, { ...e, ...patch }, store);
  await refresh();
}

export async function remove(id: string): Promise<void> {
  await del(id, store);
  await refresh();
}

export async function clearOutbox(): Promise<void> {
  await clear(store);
  await refresh();
}

/** The outbox, live. */
export function useOutbox(): OutboxEntry[] {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      if (listeners.size === 1) void refresh();
      return () => listeners.delete(cb);
    },
    () => snapshot,
  );
}
