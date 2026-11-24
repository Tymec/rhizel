import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { HttpError } from "../errors.js";
import { verifyPassword } from "./password.js";
import { createLoginLimiter } from "./rateLimit.js";

export const authRoutes: FastifyPluginAsyncZod = async (app) => {
  const limiter = createLoginLimiter();

  app.post("/api/auth/login", { schema: { body: z.object({ password: z.string().min(1) }) } }, async (req, reply) => {
    const limit = limiter.check(req.ip); // before argon2, so blocked tries cost nothing
    if (!limit.allowed) {
      reply.header("retry-after", String(limit.retryAfterSec));
      throw new HttpError(429, "rate_limited", "Too many failed tries. Wait a moment and try again.");
    }
    let ok: boolean;
    try {
      ok = await verifyPassword(app.config.passwordHash, req.body.password);
    } catch (err) {
      limiter.release(req.ip);
      throw err;
    }
    if (!ok) {
      limiter.recordFailure(req.ip);
      throw new HttpError(401, "unauthorized", "Wrong password");
    }
    limiter.recordSuccess(req.ip);
    req.session.regenerate(); // drop anything from before login
    req.session.set("authenticated", true);
    return reply.code(204).send();
  });

  app.post("/api/auth/logout", async (req, reply) => {
    req.session.delete();
    return reply.code(204).send();
  });

  app.get("/api/auth/me", async () => ({ authenticated: true as const }));
};
