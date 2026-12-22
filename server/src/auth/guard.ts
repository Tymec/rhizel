import type { FastifyInstance, FastifyReply, FastifyRequest, RouteOptions } from "fastify";
import type { Actor } from "../activity/context.js";
import { HttpError } from "../errors.js";
import { authenticateKey } from "../keys/service.js";

declare module "fastify" {
  interface FastifyRequest {
    /** Set by the developer API's guard when an assistant key with the `dev` scope made the request. */
    devActor?: Actor;
  }
}

declare module "@fastify/secure-session" {
  interface SessionData {
    authenticated: boolean;
    /** The password's session counter at login (auth/state.ts). Missing in a cookie from before it existed: 0. */
    sessions: number;
  }
}

/** Routes reachable without a session. Everything else under /api/ needs one. */
const PUBLIC_ROUTES = new Set(["/api/health", "/api/version", "/api/auth/login", "/api/auth/recover"]);

/** Identity comes only from our own signed session cookie, never from proxy headers. */
function sessionOnly(app: FastifyInstance) {
  return async (req: FastifyRequest, _reply: FastifyReply): Promise<void> => {
    if (!(await app.auth.check(req.session))) throw new HttpError(401, "unauthorized", "Log in first");
  };
}

/**
 * Adds a session check as a route-level preHandler to every /api/ route registered after this call.
 * Route-level (not a global hook) so an unknown route is still a 404, not a 401.
 */
export function guardApiRoutes(app: FastifyInstance): void {
  app.addHook("onRoute", (route: RouteOptions) => {
    if (!route.url.startsWith("/api/") || PUBLIC_ROUTES.has(route.url)) return;
    const existing = route.preHandler ? [route.preHandler].flat() : [];
    const guard = route.url.startsWith("/api/dev/")
      ? sessionOrDevKey(app)
      : route.url === "/api/events"
        ? sessionOrApiKey(app)
        : sessionOnly(app);
    route.preHandler = [guard, ...existing];
  });
}

/**
 * The developer API also takes an assistant key with the `dev` scope (the fault script on the grower's computer,
 * M2); what it does is logged under the key's name, like an assistant's changes.
 */
function sessionOrDevKey(app: FastifyInstance) {
  return async (req: FastifyRequest, _reply: FastifyReply): Promise<void> => {
    if (await app.auth.check(req.session)) return;
    const m = /^Bearer\s+(\S+)$/i.exec(req.headers.authorization ?? "");
    const key = m ? await authenticateKey(app.db, m[1]!, "dev") : null;
    if (!key) throw new HttpError(401, "unauthorized", "Log in or use an assistant key with the dev scope");
    req.devActor = { type: "assistant", id: key.id, label: key.name };
  };
}

/** The live events stream (M5a) also takes a key with the `api` scope, for apps that aren't the browser (MD). */
function sessionOrApiKey(app: FastifyInstance) {
  return async (req: FastifyRequest, _reply: FastifyReply): Promise<void> => {
    if (await app.auth.check(req.session)) return;
    const m = /^Bearer\s+(\S+)$/i.exec(req.headers.authorization ?? "");
    const key = m ? await authenticateKey(app.db, m[1]!, "api") : null;
    if (!key) throw new HttpError(401, "unauthorized", "Log in first");
  };
}
