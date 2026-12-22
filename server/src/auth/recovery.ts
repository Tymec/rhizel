import { createHash, randomInt, timingSafeEqual } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import type { Executor, Tx } from "../db/client.js";
import { setting } from "../db/schema.js";
import { RECOVERY_KEY } from "./state.js";

/** No 0/O or 1/I. 32 letters and digits, 12 of them: 60 bits. */
const ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
const LENGTH = 12;
export const CODE_MINUTES = 15;
/** Wrong tries before the code is void. */
export const CODE_TRIES = 5;

/** A code as typed: any case, with or without its dashes and spaces. */
export const normaliseCode = (typed: string) => typed.toUpperCase().replace(/[\s\p{Pd}\u2212]/gu, "");

const digest = (code: string) => createHash("sha256").update(normaliseCode(code)).digest();

/** 12 random characters in groups of four: K7QF-2MXD-9RTA. */
export function newCode(): string {
  const chars = Array.from({ length: LENGTH }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
  return chars.match(/.{4}/g)!.join("-");
}

/**
 * Makes a one-time code and stores its hash in place of any earlier one. A plain SHA-256 is enough: the code is
 * random and gone in 15 minutes. The database's clock times it, here and when it's checked.
 */
export async function createRecoveryCode(db: Executor): Promise<{ code: string; expiresAt: Date }> {
  const code = newCode();
  const value = sql`jsonb_build_object(
    'code_hash', ${digest(code).toString("hex")}::text,
    'expires_at', clock_timestamp() + make_interval(mins => ${CODE_MINUTES}::int),
    'tries', 0)`;
  const [row] = await db
    .insert(setting)
    .values({ key: RECOVERY_KEY, value })
    .onConflictDoUpdate({ target: setting.key, set: { value } })
    .returning({ value: setting.value });
  return { code, expiresAt: new Date((row!.value as { expires_at: string }).expires_at) };
}

/**
 * Tries a code; true = right, and used up. Call it under lockPassword, in a transaction that commits on false too:
 * a wrong try is counted in it. The row lock keeps out the command storing a new code meanwhile.
 */
export async function useRecoveryCode(tx: Tx, typed: string): Promise<boolean> {
  const [row] = (await tx.execute(sql`
    SELECT value->>'code_hash' AS code_hash, (value->>'tries')::int AS tries,
      (value->>'expires_at')::timestamptz > clock_timestamp() AS live
    FROM setting WHERE key = ${RECOVERY_KEY} FOR UPDATE`)) as unknown as {
    code_hash: string;
    tries: number;
    live: boolean;
  }[];
  // Without a code it compares all the same, so the answer takes as long.
  const same = timingSafeEqual(digest(typed), row ? Buffer.from(row.code_hash, "hex") : Buffer.alloc(32));
  if (!row) return false;
  const live = row.live && row.tries < CODE_TRIES;
  if (live && !same && row.tries + 1 < CODE_TRIES) {
    await tx
      .update(setting)
      .set({ value: sql`jsonb_set(${setting.value}, '{tries}', to_jsonb(${row.tries + 1}::int))` })
      .where(eq(setting.key, RECOVERY_KEY));
    return false;
  }
  // Used, run out, or its last wrong try: gone either way.
  await tx.delete(setting).where(eq(setting.key, RECOVERY_KEY));
  return live && same;
}
