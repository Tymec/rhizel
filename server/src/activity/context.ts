import { AsyncLocalStorage } from "node:async_hooks";
import type { ActorType } from "@hydrocore/shared";
import type { FastifyInstance } from "fastify";

/** Who is making changes right now (MB design §5.2). `groupId` ties entries of one action together. */
export type Actor = { type: ActorType; id: string | null; label: string; groupId?: string };

const store = new AsyncLocalStorage<Actor>();

export const USER: Actor = { type: "user", id: null, label: "You" };
export const READING_CHECK = "Reading check";
export const JOURNAL_PURGE: Actor = { type: "system", id: null, label: "Journal clean-up" };
export const SPECIES_SYNC: Actor = { type: "system", id: null, label: "Species sync" };

export const currentActor = (): Actor | undefined => store.getStore();

/** Runs fn as `actor`; a nested call overrides, and the outer actor is back afterwards. */
export function withActor<T>(actor: Actor, fn: () => Promise<T>): Promise<T> {
  return store.run(actor, fn);
}

/** The same actor with a group id, so the entries made inside fn belong together. */
export function inGroup<T>(groupId: string, fn: () => Promise<T>): Promise<T> {
  const actor = currentActor();
  if (!actor) throw new Error("activity: no actor");
  return withActor({ ...actor, groupId }, fn);
}

/**
 * Every /api/ request with a valid session acts as the user. Runs as a preHandler after the session guard,
 * so the handler and everything it awaits see the actor.
 */
export function registerActorHook(app: FastifyInstance): void {
  app.addHook("preHandler", (req, _reply, done) => {
    if (req.url.startsWith("/api/") && req.session.get("authenticated") === true) store.enterWith(USER);
    done();
  });
}
