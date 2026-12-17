import { ALIAS_LEN, ALIAS_MAX, foldAlias } from "@rhizel/shared";
import { strings } from "../strings";

export type CleanAlias = { ok: true; value: string } | { ok: false; error: string | null };

/**
 * One typed other name against the ones already listed and the thing's own name. `error: null` means "nothing typed":
 * no message, just nothing to add. The server stays the authority; this only saves a round trip.
 */
export function cleanAlias(draft: string, existing: string[], ownName: string): CleanAlias {
  const value = draft.trim();
  if (!value) return { ok: false, error: null };
  if (value.length > ALIAS_LEN) return { ok: false, error: strings.aliases.tooLong };
  if (foldAlias(value) === foldAlias(ownName)) return { ok: false, error: strings.aliases.sameAsName };
  if (existing.some((a) => foldAlias(a) === foldAlias(value))) return { ok: false, error: strings.aliases.taken };
  if (existing.length >= ALIAS_MAX) return { ok: false, error: strings.aliases.tooMany };
  return { ok: true, value };
}

/** Whether the grower changed the list: forms send `aliases` only then (the whole list replaces the old one). */
export function aliasesChanged(before: string[] | undefined, after: string[]): boolean {
  const a = before ?? [];
  return a.length !== after.length || a.some((x, i) => x !== after[i]);
}
