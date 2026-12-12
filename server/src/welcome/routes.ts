import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { getWelcome, hideWelcome, showWelcome } from "./service.js";

/** Today's welcome guide for a new install (UI state: no Activity entries). */
export const welcomeRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get("/api/welcome", async () => getWelcome(app.db));
  app.post("/api/welcome/hide", async (_req, reply) => {
    await hideWelcome(app.db);
    return reply.code(204).send();
  });
  app.post("/api/welcome/show", async (_req, reply) => {
    await showWelcome(app.db);
    return reply.code(204).send();
  });
};
