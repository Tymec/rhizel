import { hash, verify } from "@node-rs/argon2";

/** argon2id (the library default; its Algorithm const enum can't be imported under verbatimModuleSyntax). */
export function hashPassword(pw: string): Promise<string> {
  return hash(pw);
}

export async function verifyPassword(passwordHash: string, pw: string): Promise<boolean> {
  try {
    return await verify(passwordHash, pw);
  } catch {
    return false; // malformed hash in config → nobody gets in
  }
}
