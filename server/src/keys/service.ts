import { createHash, randomBytes } from "node:crypto";
import type { KeyCreatedView, KeyCreateInput, KeyScope, KeyView } from "@rhizel/shared";
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { record } from "../activity/record.js";
import { clockNow } from "../clock.js";
import type { Db, Executor } from "../db/client.js";
import { accessKey } from "../db/schema.js";
import { ConflictError, isUniqueViolation, NotFoundError } from "../errors.js";

const TOKEN_PREFIX = "rz_";
const hashOf = (token: string) => createHash("sha256").update(token).digest("hex");

type Row = typeof accessKey.$inferSelect;
const view = (r: Row): KeyView => ({
  id: r.id,
  name: r.name,
  prefix: r.prefix,
  scopes: r.scopes as KeyScope[],
  created_at: r.createdAt.toISOString(),
  last_used_at: r.lastUsedAt?.toISOString() ?? null,
  revoked_at: r.revokedAt?.toISOString() ?? null,
});
const ref = (r: Row) => ({ type: "key", id: r.id, label: r.name });

export async function createKey(tx: Executor, input: KeyCreateInput): Promise<KeyCreatedView> {
  const [taken] = await tx
    .select({ id: accessKey.id })
    .from(accessKey)
    .where(and(sql`lower(${accessKey.name}) = lower(${input.name})`, isNull(accessKey.revokedAt)));
  const nameTaken = () => new ConflictError(`There's already a key called “${input.name}”`);
  if (taken) throw nameTaken();

  const token = TOKEN_PREFIX + randomBytes(32).toString("base64url");
  const [row] = await tx
    .insert(accessKey)
    .values({ name: input.name, prefix: token.slice(3, 11), hash: hashOf(token), scopes: input.scopes })
    .returning()
    .catch((err: unknown) => {
      // Another create with this name committed between our check and this insert.
      throw isUniqueViolation(err, "access_key_active_name_uq") ? nameTaken() : err;
    });
  // Never the token or its hash: the log is exported and shown in the app.
  await record(tx, { action: "key.create", target: ref(row!), data: { prefix: row!.prefix, scopes: row!.scopes } });
  return { ...view(row!), token };
}

export async function listKeys(db: Executor): Promise<KeyView[]> {
  const rows = await db
    .select()
    .from(accessKey)
    .orderBy(sql`${accessKey.revokedAt} is null desc`, desc(accessKey.createdAt));
  return rows.map(view);
}

export async function revokeKey(tx: Executor, id: string): Promise<KeyView> {
  const [old] = await tx.select().from(accessKey).where(eq(accessKey.id, id)).for("update");
  if (!old) throw new NotFoundError("No such key");
  if (old.revokedAt) return view(old);
  const [row] = await tx.update(accessKey).set({ revokedAt: clockNow() }).where(eq(accessKey.id, id)).returning();
  await record(tx, { action: "key.revoke", target: ref(row!), data: { prefix: row!.prefix } });
  return view(row!);
}

export type KeyIdentity = { id: string; name: string; scopes: KeyScope[] };

/** The live key behind a raw token, if it has the scope; notes when it was used (at most once a minute). */
export async function authenticateKey(
  db: Db,
  token: string,
  scope: KeyScope,
  now = clockNow(),
): Promise<KeyIdentity | null> {
  if (!token.startsWith(TOKEN_PREFIX)) return null;
  const [row] = await db
    .select()
    .from(accessKey)
    .where(and(eq(accessKey.hash, hashOf(token)), isNull(accessKey.revokedAt)));
  if (!row?.scopes.includes(scope)) return null;
  await db
    .update(accessKey)
    .set({ lastUsedAt: now })
    .where(
      and(
        eq(accessKey.id, row.id),
        sql`(${accessKey.lastUsedAt} is null or ${accessKey.lastUsedAt} <= ${now.toISOString()}::timestamptz - interval '1 minute')`,
      ),
    );
  return { id: row.id, name: row.name, scopes: row.scopes as KeyScope[] };
}
