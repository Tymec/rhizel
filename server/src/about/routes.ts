import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { getAbout, markSeen } from "./service.js";

/** Settings › General › About and the "What's new" sheet. (/api/version, without a login, is in app.ts.) */
export const aboutRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get("/api/about", async () => getAbout(app.db, app.config));
  app.post("/api/about/seen", async (_req, reply) => {
    await markSeen(app.db, app.config.build);
    return reply.code(204).send();
  });
};
