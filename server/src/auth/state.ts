import { eq, sql } from "drizzle-orm";
import type { FastifyRequest } from "fastify";
import { z } from "zod";
import type { Db, Executor, Tx } from "../db/client.js";
import { setting } from "../db/schema.js";

/**
 * The password set in the app, in the `setting` table. Instance-only, like the push keys: never in an export, a
 * backup or GET /api/settings (those read an allowlist of keys), and a restore leaves it alone.
 */
export const PASSWORD_KEY = "auth_password";
/** The one-time recovery code (auth/recovery.ts). Instance-only too. */
export const RECOVERY_KEY = "auth_recovery";

/** `sessions` goes up with every new password; a session cookie counts only while it carries the current number. */
const StoredSchema = z.object({ hash: z.string().min(1), sessions: z.number().int().min(1) });
/** The password in force. `sessions` 0: none was set in the app yet, so it's the one from the environment. */
export type Password = { hash: string; sessions: number };

type Session = Pick<FastifyRequest["session"], "get">;

async function read(db: Executor, envHash: string): Promise<Password> {
  const [row] = await db.select().from(setting).where(eq(setting.key, PASSWORD_KEY));
  // A damaged row must not bring the environment's password back, so it's an error.
  return row ? StoredSchema.parse(row.value) : { hash: envHash, sessions: 0 };
}

/** One password change or recovery try at a time, until the transaction ends. */
export async function lockPassword(tx: Tx): Promise<void> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('auth:password'))`);
}

/**
 * Stores a new password hash with the next session number and voids a waiting recovery code. Call it under
 * lockPassword, and pass the result to AuthState.adopt once the transaction has committed.
 */
export async function storePassword(tx: Tx, hash: string): Promise<Password> {
  const { sessions } = await read(tx, "");
  const next: Password = { hash, sessions: sessions + 1 };
  await tx
    .insert(setting)
    .values({ key: PASSWORD_KEY, value: next })
    .onConflictDoUpdate({ target: setting.key, set: { value: next } });
  await tx.delete(setting).where(eq(setting.key, RECOVERY_KEY));
  return next;
}

/**
 * The password in force, kept in memory so checking a session costs no query. This process is the only one that
 * changes it (the recovery command only stores a code).
 */
export class AuthState {
  private listeners = new Set<() => void>();
  /** A change failed without a clear answer (the connection broke at commit): read it again before trusting it. */
  private stale = false;

  private constructor(
    private readonly db: Db,
    private readonly envHash: string,
    private password: Password,
  ) {}

  static async load(db: Db, envHash: string): Promise<AuthState> {
    return new AuthState(db, envHash, await read(db, envHash));
  }

  async current(): Promise<Password> {
    if (this.stale) {
      this.stale = false; // before the read: a change that fails during it marks it again
      try {
        this.adopt(await read(this.db, this.envHash));
      } catch (err) {
        this.stale = true;
        throw err;
      }
    }
    return this.password;
  }

  /** Is this session logged in with the password in force? */
  valid(session: Session): boolean {
    return session.get("authenticated") === true && (session.get("sessions") ?? 0) === this.password.sessions;
  }

  /** The guards' check: like valid(), after a re-read if the last change ended unclearly. */
  async check(session: Session): Promise<boolean> {
    await this.current();
    return this.valid(session);
  }

  /** A new password was committed. Never goes back: two changes may finish in either order. */
  adopt(p: Password): void {
    if (p.sessions <= this.password.sessions) return;
    this.password = p;
    for (const l of this.listeners) l();
  }

  markStale(): void {
    this.stale = true;
  }

  /** Runs when a new password has logged the other sessions out. */
  onChange(fn: () => void): void {
    this.listeners.add(fn);
  }
}
