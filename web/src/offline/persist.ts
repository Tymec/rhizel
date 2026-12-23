import { createAsyncStoragePersister } from "@tanstack/query-async-storage-persister";
import { createStore, del, get, set } from "idb-keyval";

/** What was last loaded stays on the phone, so the app opens offline (design: offline queue). */
const store = createStore("rhizel", "cache");
const KEY = "rz-query-cache";

export const CACHE_MAX_AGE = 7 * 24 * 60 * 60 * 1000;

/** Not kept on the phone: big, only useful live, or (a camera's address) able to hold a password. */
const NOT_KEPT = new Set(["activity", "search", "backups", "gallery", "camera", "camera-live"]);
export const isKept = (queryKey: readonly unknown[]): boolean => !NOT_KEPT.has(String(queryKey[0]));

export const persister = createAsyncStoragePersister({
  storage: {
    getItem: (k) => get<string>(k, store).then((v) => v ?? null),
    setItem: (k, v) => set(k, v, store),
    removeItem: (k) => del(k, store),
  },
  key: KEY,
  throttleTime: 1000,
});

/** Logout: nothing of this grower's data stays on the phone. */
export async function clearPersistedCache(): Promise<void> {
  await persister.removeClient();
}
