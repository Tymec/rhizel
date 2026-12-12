/**
 * The new-species detour from a wish's packet or plant form (design: wishlist). The species page is a normal history
 * entry: Back on it returns to the form, and saving goes back too (`navigate(-1)`), handing the new species over here
 * instead of in a new URL. The record is tied to the form's history entry (its location key), so only that entry reads
 * it, as often as it renders (StrictMode, Back and Forward), and a new detour replaces it.
 *
 * Kept in sessionStorage so a reload on the species page doesn't lose it; in memory when storage isn't there.
 */
export type Detour = {
  /** The form's history entry. */
  key: string;
  wishId: string;
  /** "packet": the wishlist's packet sheet; "plant": Add plant. */
  form: "packet" | "plant";
  /** The species added (or picked) on the way, once there is one. */
  species?: string;
  /** Add plant was a dialog over a page: that page opens it again on the way back (at this spot, if it had one). */
  sheet?: boolean;
  site?: string;
};

/** Location state on the species page when it was opened from a wish's form. */
export const DETOUR_STATE = { wishDetour: true } as const;
export const isDetour = (state: unknown): boolean =>
  !!state && typeof state === "object" && (state as { wishDetour?: unknown }).wishDetour === true;

const KEY = "rhizel.wishDetour";
let memory: Detour | null = null;

/** The in-memory copy first (a storage write may have failed, e.g. quota); storage after a reload. */
function read(): Detour | null {
  if (memory) return memory;
  try {
    const raw = sessionStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as Detour) : null;
  } catch {
    return null;
  }
}

function write(d: Detour | null): void {
  memory = d;
  try {
    if (d) sessionStorage.setItem(KEY, JSON.stringify(d));
    else sessionStorage.removeItem(KEY);
  } catch {
    // Storage blocked: the in-memory copy still works until a reload.
  }
}

/** Called as the form's "Add as new species" link is followed. */
export const startDetour = (d: Omit<Detour, "species">): void => write({ ...d });

/** The species page saved (or picked) a species: the form gets it when Back lands on it. */
export function handSpecies(species: string): void {
  const d = read();
  if (d) write({ ...d, species });
}

/** The detour that returns to this history entry, if any. */
export function detourFor(key: string): Detour | null {
  const d = read();
  return d && d.key === key ? d : null;
}

/** The form saved or closed: nothing to come back to. */
export const endDetour = (): void => write(null);
