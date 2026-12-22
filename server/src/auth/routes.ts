import { PasswordChangeSchema, PasswordRecoverSchema } from "@rhizel/shared";
import type { FastifyReply, FastifyRequest } from "fastify";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { USER, withActor } from "../activity/context.js";
import { record } from "../activity/record.js";
import type { Tx } from "../db/client.js";
import { HttpError } from "../errors.js";
import { hashPassword, verifyPassword } from "./password.js";
import { createLoginLimiter } from "./rateLimit.js";
import { useRecoveryCode } from "./recovery.js";
import { lockPassword, type Password, storePassword } from "./state.js";

export const authRoutes: FastifyPluginAsyncZod = async (app) => {
  /** One limit for every guess: a login, the current password of a change, a recovery code. */
  const limiter = createLoginLimiter();

  /** Runs one guess under the limit; `run` answers null when the guess was wrong. */
  async function guess<T>(req: FastifyRequest, reply: FastifyReply, run: () => Promise<T | null>): Promise<T | null> {
    const limit = limiter.check(req.ip); // before argon2, so blocked tries cost nothing
    if (!limit.allowed) {
      reply.header("retry-after", String(limit.retryAfterSec));
      throw new HttpError(429, "rate_limited", "Too many failed tries. Wait a moment and try again.");
    }
    let out: T | null;
    try {
      out = await run();
    } catch (err) {
      limiter.release(req.ip);
      throw err;
    }
    if (out === null) limiter.recordFailure(req.ip);
    else limiter.recordSuccess(req.ip);
    return out;
  }

  /** Logs this browser in, on the session number of the password it proved. */
  function logIn(req: FastifyRequest, sessions: number) {
    req.session.regenerate(); // drop anything from before login
    req.session.set("authenticated", true);
    req.session.set("sessions", sessions);
  }

  /** Runs a password change in one transaction; every other session is out as soon as it has committed. */
  async function change(fn: (tx: Tx) => Promise<Password | null>): Promise<Password | null> {
    let next: Password | null;
    try {
      next = await app.db.transaction(async (tx) => {
        await lockPassword(tx);
        return fn(tx);
      });
    } catch (err) {
      app.auth.markStale(); // it may have committed all the same
      throw err;
    }
    if (next) app.auth.adopt(next);
    return next;
  }

  app.post("/api/auth/login", { schema: { body: z.object({ password: z.string().min(1) }) } }, async (req, reply) => {
    const proved = await guess(req, reply, async () => {
      // The hash and its session number are read together: a login with the old password that finishes after a
      // change gets a cookie that is already out.
      const p = await app.auth.current();
      return (await verifyPassword(p.hash, req.body.password)) ? p : null;
    });
    if (!proved) throw new HttpError(401, "unauthorized", "Wrong password");
    logIn(req, proved.sessions);
    return reply.code(204).send();
  });

  app.post("/api/auth/password", { schema: { body: PasswordChangeSchema } }, async (req, reply) => {
    const next = await guess(req, reply, async () => {
      const before = await app.auth.current();
      if (!(await verifyPassword(before.hash, req.body.current))) return null;
      const hash = await hashPassword(req.body.password);
      return change(async (tx) => {
        const p = await storePassword(tx, hash);
        // Another change got in first: this session is out, and so is the password it gave. Rolls back.
        if (p.sessions !== before.sessions + 1) throw new HttpError(401, "unauthorized", "Log in first");
        await record(tx, { action: "password.change" });
        return p;
      });
    });
    // 403, not 401: the session is fine, so the app must not go to the login page.
    if (!next) throw new HttpError(403, "forbidden", "That isn't the current password");
    logIn(req, next.sessions);
    return reply.code(204).send();
  });

  app.post("/api/auth/recover", { schema: { body: PasswordRecoverSchema } }, async (req, reply) => {
    const next = await guess(req, reply, async () => {
      // Hashed before the code is checked: the slow part takes the same time for any code.
      const hash = await hashPassword(req.body.password);
      return withActor(USER, () =>
        change(async (tx) => {
          if (!(await useRecoveryCode(tx, req.body.code))) return null;
          const p = await storePassword(tx, hash);
          await record(tx, { action: "password.recover" });
          return p;
        }),
      );
    });
    // One answer for a wrong, expired, used or missing code.
    if (!next) throw new HttpError(403, "forbidden", "That code isn't right or has run out");
    logIn(req, next.sessions);
    return reply.code(204).send();
  });

  app.post("/api/auth/logout", async (req, reply) => {
    req.session.delete();
    return reply.code(204).send();
  });

  app.get("/api/auth/me", async () => ({ authenticated: true as const }));
};
