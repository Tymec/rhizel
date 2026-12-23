import { NodeIdSchema, SimCreateSchema } from "@rhizel/shared";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { USER, withActor } from "../activity/context.js";
import { NotFoundError } from "../errors.js";
import { requireRuntime } from "../nodes/service.js";
import { getSettings, timezoneFor } from "../settings/service.js";
import { createSim, injectFault, injectSafetyFault, listSims, removeSim } from "./service.js";

const Params = z.object({ id: NodeIdSchema });
const seconds = z
  .number()
  .int()
  .min(1)
  .max(30 * 86_400)
  .optional();
const entity = z.string().regex(/^[a-z0-9_]{1,32}$/);

/**
 * The developer API (M2): simulated nodes and the fault script (`pnpm sim`). Only while developer mode is on; a
 * session or an assistant key with the `dev` scope (checked in auth/guard.ts).
 */
export const simRoutes: FastifyPluginAsyncZod = async (app) => {
  // Route-level, so it runs after the login check (a caller without one can't tell whether it's on).
  app.addHook("onRoute", (route) => {
    if (!route.url.startsWith("/api/dev/")) return;
    const existing = route.preHandler ? [route.preHandler].flat() : [];
    route.preHandler = [...existing, devModeOn];
  });
  async function devModeOn() {
    if (!(await getSettings(app.db, app.config)).developer_mode) throw new NotFoundError("Developer mode is off");
  }

  /** A dev key's changes are logged under its name; a session's as yours. */
  const as = <T>(req: { devActor?: Parameters<typeof withActor>[0] }, fn: () => Promise<T>) =>
    withActor(req.devActor ?? USER, fn);

  app.get("/api/dev/sims", () => listSims(app.db, app.sims));
  app.post("/api/dev/sims", { schema: { body: SimCreateSchema } }, async (req, reply) => {
    const rt = requireRuntime(app.nodes);
    const tz = await timezoneFor(app.db, app.config);
    return reply
      .code(201)
      .send(await as(req, () => createSim(app.db, rt, app.sims, req.body.kind, tz, req.body.pot_type)));
  });
  app.delete("/api/dev/sims/:id", { schema: { params: Params } }, async (req, reply) => {
    const rt = requireRuntime(app.nodes);
    const tz = await timezoneFor(app.db, app.config);
    await as(req, () => removeSim(app.db, rt, app.sims, req.params.id, tz, app.config.photoDir));
    return reply.code(204).send();
  });

  const fault = <S extends z.ZodType>(
    name: string,
    body: S,
    toFault: (b: z.infer<S>) => Parameters<typeof injectFault>[3],
  ) =>
    app.post(`/api/dev/sims/:id/${name}`, { schema: { params: Params, body } }, async (req) => {
      requireRuntime(app.nodes);
      return as(req, () => injectFault(app.db, app.sims, req.params.id, toFault(req.body as z.infer<S>)));
    });
  fault(
    "set",
    z.object({
      entity,
      value: z.union([z.number().refine(Number.isFinite), z.boolean()]),
      for_s: seconds,
      quality: z.enum(["ok", "warming_up", "uncalibrated", "stale", "out_of_range", "fault", "test"]).optional(),
    }),
    (b) => ({ action: "set", ...b }),
  );
  fault("drift", z.object({ entity, per_hour: z.number().refine(Number.isFinite) }), (b) => ({
    action: "drift",
    ...b,
  }));
  fault("drop", z.object({ entity, for_s: seconds }), (b) => ({ action: "drop", ...b }));
  fault("offline", z.object({ for_s: seconds }), (b) => ({ action: "offline", ...b }));
  fault("online", z.object({}), () => ({ action: "online" }));
  fault("wake", z.object({}), () => ({ action: "wake" }));
  fault("press", z.object({}), () => ({ action: "press" }));
  fault("reset", z.object({}), () => ({ action: "reset" }));
  fault(
    "raw",
    z.object({
      suffix: z
        .string()
        .regex(
          /^(status|meta|event|safety|config\/reported|cmd\/result|e\/[a-z0-9_]{1,32}\/state|job\/[a-z0-9_]{1,32})$/,
        ),
      payload: z.string().max(20_000),
    }),
    (b) => ({ action: "raw", ...b }),
  );

  const safetyTriggerBody = z.discriminatedUnion("action", [
    z.object({ action: z.literal("wet"), entity }),
    z.object({ action: z.literal("dry"), entity }),
    z.object({ action: z.literal("fault"), entity }),
    z.object({ action: z.literal("safe_hold"), enabled: z.boolean() }),
    z.object({ action: z.literal("bus_disagree"), enabled: z.boolean() }),
    z.object({ action: z.literal("button_maint") }),
    z.object({ action: z.literal("expire_maint") }),
  ]);
  app.post("/api/dev/sims/:id/safety", { schema: { params: Params, body: safetyTriggerBody } }, async (req) => {
    requireRuntime(app.nodes);
    return as(req, () => injectSafetyFault(app.db, app.sims, req.params.id, req.body));
  });
};
