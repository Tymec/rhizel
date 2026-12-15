import { ALIAS_LEN, ALIAS_MAX, foldAlias } from "@rhizel/shared";
import { changes } from "./activity/record.js";
import { invalid } from "./errors.js";

export { foldAlias };

/**
 * The trimmed list of other names, or a 400 with a plain message. `display` is the thing's own name: an alias
 * equal to it (ignoring case and accents) is refused; leave it null for things with no name of their own.
 */
export function assertAliases(display: string | null, aliases: readonly string[] | undefined): string[] {
  const list = (aliases ?? []).map((a) => a.trim());
  if (list.length > ALIAS_MAX) throw invalid(`At most ${ALIAS_MAX} other names`);
  const seen = new Set<string>();
  const own = display ? foldAlias(display) : null;
  for (const a of list) {
    if (a === "") throw invalid("An other name can't be empty");
    if ([...a].length > ALIAS_LEN) throw invalid(`Other names are at most ${ALIAS_LEN} characters`);
    const key = foldAlias(a);
    if (key === own) throw invalid(`"${a}" is already its own name`);
    if (seen.has(key)) throw invalid("Each other name only once");
    seen.add(key);
  }
  return list;
}

/** The list to store: `existing` when the patch leaves aliases out, the checked new list when it gives one. */
export function aliasPatch(
  existing: readonly string[],
  patch: readonly string[] | undefined,
  display: string | null = null,
): string[] {
  return patch === undefined ? [...existing] : assertAliases(display, patch);
}

/** The activity diff for an alias edit, `{aliases: [before, after]}`, or null when nothing changed. */
export function aliasChanges(before: readonly string[], after: readonly string[]) {
  return changes({ aliases: [...before] }, { aliases: [...after] }, ["aliases"]);
}
