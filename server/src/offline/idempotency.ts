import { IDEMPOTENCY_HEADER } from "@rhizel/shared";
import { eq, lt, sql } from "drizzle-orm";
import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import type { Db, Tx } from "../db/client.js";
import { idempotencyKey } from "../db/schema.js";
import { HttpError } from "../errors.js";

const KEEP_DAYS = 30;

/**
 * Runs a queued write (design: offline queue). With an Idempotency-Key header: in one transaction, a key already
 * stored answers its stored status and body without running `fn`; otherwise `fn` runs and the key is stored with its
 * answer in that same transaction, so a write and its key are never apart. A refused write (throws) stores nothing.
 * Two requests with one key queue on an advisory lock: the second gets the first's answer. Without the header it's
 * just `fn(db)`.
 */
export async function withIdempotency<T>(
  db: Db,
  req: FastifyRequest,
  reply: FastifyReply,
  status: number,
  fn: (ex: Db | Tx) => Promise<T>,
): Promise<FastifyReply> {
  const raw = req.headers[IDEMPOTENCY_HEADER];
  if (raw === undefined) {
    const body = await fn(db);
    return body === undefined ? reply.code(status).send() : reply.code(status).send(body);
  }
  const key = z.uuid().safeParse(raw);
  if (!key.success) throw new HttpError(400, "invalid_input", "The Idempotency-Key header must be a UUID");
  const route = `${req.method} ${req.routeOptions.url}`;
  const out = await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${key.data}))`);
    const [seen] = await tx.select().from(idempotencyKey).where(eq(idempotencyKey.key, key.data));
    if (seen) {
      if (seen.route !== route) throw new HttpError(422, "invalid_input", "That key was used for something else");
      return { status: seen.status, body: seen.body as unknown };
    }
    const body = await fn(tx);
    await tx.insert(idempotencyKey).values({ key: key.data, route, status, body: (body ?? null) as never });
    return { status, body: body as unknown };
  });
  return out.body === undefined || out.body === null
    ? reply.code(out.status).send()
    : reply.code(out.status).send(out.body);
}

/** Forgets keys older than 30 days (a queue never waits that long). */
export async function cleanupIdempotencyKeys(db: Db, now = new Date()): Promise<void> {
  await db.delete(idempotencyKey).where(lt(idempotencyKey.createdAt, new Date(now.getTime() - KEEP_DAYS * 86_400_000)));
}
