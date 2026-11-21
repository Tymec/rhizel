import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { HttpError } from "../errors.js";
import { verifyPassword } from "./password.js";

export const authRoutes: FastifyPluginAsyncZod = async (app) => {
  app.post("/api/auth/login", { schema: { body: z.object({ password: z.string().min(1) }) } }, async (req, reply) => {
    if (!(await verifyPassword(app.config.passwordHash, req.body.password))) {
      throw new HttpError(401, "unauthorized", "Wrong password");
    }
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
