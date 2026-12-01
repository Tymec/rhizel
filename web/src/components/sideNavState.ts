import { useSyncExternalStore } from "react";
import { useNarrowWide } from "../useWide";

const STORAGE_KEY = "rz-nav-collapsed";
const CHANGE_EVENT = "rz-nav-change";

type StoredPref = "1" | "0" | null;

let memoryPref: StoredPref = null;

function readStored(): StoredPref {
  try {
    const v = localStorage.getItem(STORAGE_KEY);
    if (v === "1" || v === "0") return v;
    return null;
  } catch {
    return memoryPref;
  }
}

function subscribe(onStoreChange: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const onStorage = (e: StorageEvent) => {
    if (e.key === null || e.key === STORAGE_KEY) onStoreChange();
  };
  window.addEventListener(CHANGE_EVENT, onStoreChange);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(CHANGE_EVENT, onStoreChange);
    window.removeEventListener("storage", onStorage);
  };
}

/** Shared sidebar collapse state across SideNav, SettingsSideNav, and shell grid wrappers. */
export function useNavCollapsed(): boolean {
  const narrowWide = useNarrowWide();
  const pref = useSyncExternalStore(subscribe, readStored, () => null);
  return pref === null ? narrowWide : pref === "1";
}

/** Persist the user's collapse/expand choice and notify all sidebar listeners. */
export function toggleNavCollapsed(current: boolean): void {
  const next: StoredPref = current ? "0" : "1";
  memoryPref = next;
  try {
    localStorage.setItem(STORAGE_KEY, next);
  } catch {
    // Blocked storage: keep preference in memory for this visit.
  }
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(CHANGE_EVENT));
}
