/**
 * The app was called hydro-core, and its per-device choices were saved under `hc-…` keys.
 * Copies each one to its `rz-…` key once, so a rename doesn't reset the theme or the push device.
 */
export function migrateLegacyKeys(): void {
  try {
    for (const name of ["appearance", "push-device", "last-product", "today-group"]) {
      const old = localStorage.getItem(`hc-${name}`);
      if (old === null) continue;
      if (localStorage.getItem(`rz-${name}`) === null) localStorage.setItem(`rz-${name}`, old);
      localStorage.removeItem(`hc-${name}`);
    }
  } catch {
    // Storage blocked: nothing to move.
  }
}
