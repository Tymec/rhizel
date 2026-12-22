import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import type { ActorType } from "@rhizel/shared";
import type { FastifyInstance, FastifyRequest } from "fastify";

/**
 * Who is making changes right now (MB design §5.2). `groupId` ties entries of one action together; `reason` is an
 * assistant's own words for why, kept on each of them.
 */
export type Actor = { type: ActorType; id: string | null; label: string; groupId?: string; reason?: string };

const store = new AsyncLocalStorage<Actor | undefined>();

export const USER: Actor = { type: "user", id: null, label: "You" };
export const READING_CHECK = "Reading check";
export const JOURNAL_PURGE: Actor = { type: "system", id: null, label: "Journal clean-up" };
export const SPECIES_SYNC: Actor = { type: "system", id: null, label: "Kind sync" };
export const SETTLING_CHECK: Actor = { type: "system", id: null, label: "Settling-in check" };
/** Node values against the targets: alerts and sensor tasks (M5a). */
export const SENSOR_CHECK: Actor = { type: "automation", id: null, label: "Sensor check" };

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

/** Groups fn's entries when `when` holds (e.g. a create that also marks a wish got), unless already in a group. */
export function inGroupWhen<T>(when: boolean, fn: () => Promise<T>): Promise<T> {
  return when && !currentActor()?.groupId ? inGroup(randomUUID(), fn) : fn();
}

/** The actor a request starts with: the user for an /api/ request with a valid session, else none. */
const actorForRequest = (req: FastifyRequest): Actor | undefined =>
  req.url.startsWith("/api/") && req.session.get("authenticated") === true ? USER : undefined;

/**
 * Sets the actor at the start of **every** request, also to "none": `enterWith` sticks to the async context,
 * so without the reset a request on a reused keep-alive connection would inherit the previous one's actor.
 */
export function registerActorHook(app: FastifyInstance): void {
  app.addHook("onRequest", (req, _reply, done) => {
    store.enterWith(actorForRequest(req));
    done();
  });
}
