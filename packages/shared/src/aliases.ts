import { z } from "zod";

/** Other names for a thing (search finds it by them). At most this many, each at most this long. */
export const ALIAS_MAX = 10;
export const ALIAS_LEN = 40;

/** Compare names ignoring case and accents. */
export function foldAlias(s: string): string {
  return s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
}

export const AliasesSchema = z
  .array(
    z
      .string()
      .trim()
      .min(1)
      .refine((s) => [...s].length <= ALIAS_LEN, { message: `At most ${ALIAS_LEN} characters` }),
  )
  .max(ALIAS_MAX)
  .refine((list) => new Set(list.map(foldAlias)).size === list.length, { message: "Each other name only once" });
export type Aliases = z.infer<typeof AliasesSchema>;

/** `aliases` as it sits on a create or patch input: send the whole list to replace it, leave it out to keep it. */
export const aliasesField = { aliases: AliasesSchema.optional() };
