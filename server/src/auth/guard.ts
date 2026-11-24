import type { FastifyInstance, FastifyReply, FastifyRequest, RouteOptions } from "fastify";
import { HttpError } from "../errors.js";

declare module "@fastify/secure-session" {
  interface SessionData {
    authenticated: boolean;
  }
}

/** Routes reachable without a session. Everything else under /api/ needs one. */
const PUBLIC_ROUTES = new Set(["/api/health", "/api/version", "/api/auth/login"]);

export async function requireSession(req: FastifyRequest, _reply: FastifyReply): Promise<void> {
  // Identity comes only from our own signed session cookie, never from proxy headers.
  if (req.session.get("authenticated") !== true) {
    throw new HttpError(401, "unauthorized", "Log in first");
  }
}

/**
 * Adds requireSession as a route-level preHandler to every /api/ route registered after this call.
 * Route-level (not a global hook) so an unknown route is still a 404, not a 401.
 */
export function guardApiRoutes(app: FastifyInstance): void {
  app.addHook("onRoute", (route: RouteOptions) => {
    if (!route.url.startsWith("/api/") || PUBLIC_ROUTES.has(route.url)) return;
    const existing = route.preHandler ? [route.preHandler].flat() : [];
    route.preHandler = [requireSession, ...existing];
  });
}
