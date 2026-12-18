import {
  ENV_TARGETS,
  EXT_METRICS,
  ExtBrowseInputSchema,
  ExtDeviceInputSchema,
  ExtDevicePatchSchema,
  type ExternalView,
  ExtLoginInputSchema,
  ExtLoginPasswordInputSchema,
  ExtLoginPatchSchema,
  ExtPeekInputSchema,
  ExtPreviewInputSchema,
  SERIES_RANGES,
} from "@rhizel/shared";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { clockNow } from "../clock.js";
import { browse } from "./browse.js";
import { createLogin, deleteLogin, loginViews, newLoginPassword, updateLogin } from "./logins.js";
import { peek, preview } from "./peek.js";
import { envSeriesFor } from "./read.js";
import { createDevice, deleteDevice, deviceViews, getDevice, updateDevice } from "./service.js";

const IdParams = z.object({ id: z.uuid() });
const SeriesQuery = z.object({
  target_type: z.enum(ENV_TARGETS),
  target_id: z.uuid(),
  metric: z.enum(EXT_METRICS),
  range: z.enum(SERIES_RANGES).default("24h"),
});

/**
 * External devices (MQ): devices, the test view and broker logins. Session only, like every /api route but the
 * events stream; logins are app-only (no assistant tool), so their passwords never reach a chat.
 */
export const externalRoutes: FastifyPluginAsyncZod = async (app) => {
  const { db } = app;
  const brokerHost = () => {
    const url = app.config.mqtt?.url;
    if (!url) return { host: null, port: null };
    const host = app.config.mqtt?.nodeHost ?? null;
    const port = app.config.mqtt?.nodePort ?? null;
    return { host, port };
  };

  app.get("/api/external", async (): Promise<ExternalView> => {
    return {
      broker: {
        configured: Boolean(app.config.mqtt),
        connected: Boolean(app.external.ingest?.client.connected),
        ...brokerHost(),
      },
      devices: await deviceViews(db),
      logins: await loginViews(db),
    };
  });

  app.get("/api/external/devices/:id", { schema: { params: IdParams } }, async (req) => getDevice(db, req.params.id));
  app.post("/api/external/devices", { schema: { body: ExtDeviceInputSchema } }, async (req, reply) =>
    reply.code(201).send(await createDevice(db, req.body, app.bus)),
  );
  app.patch("/api/external/devices/:id", { schema: { params: IdParams, body: ExtDevicePatchSchema } }, async (req) =>
    updateDevice(db, req.params.id, req.body, app.bus),
  );
  app.delete("/api/external/devices/:id", { schema: { params: IdParams } }, async (req, reply) => {
    await deleteDevice(db, req.params.id, app.bus);
    return reply.code(204).send();
  });

  app.post("/api/external/peek", { schema: { body: ExtPeekInputSchema } }, async (req) =>
    peek(db, app.external.ingest, req.body.topic, req.body.wait_s),
  );
  app.post("/api/external/browse", { schema: { body: ExtBrowseInputSchema } }, async (req) =>
    browse(db, app.external.ingest, req.body),
  );
  app.post("/api/external/preview", { schema: { body: ExtPreviewInputSchema } }, async (req) =>
    preview(db, app.external.ingest, req.body),
  );

  app.post("/api/external/logins", { schema: { body: ExtLoginInputSchema } }, async (req, reply) =>
    reply.code(201).send(await createLogin(db, app.nodes, req.body)),
  );
  app.patch("/api/external/logins/:id", { schema: { params: IdParams, body: ExtLoginPatchSchema } }, async (req) =>
    updateLogin(db, app.nodes, req.params.id, req.body),
  );
  app.post(
    "/api/external/logins/:id/password",
    { schema: { params: IdParams, body: ExtLoginPasswordInputSchema.nullish() } },
    async (req) => newLoginPassword(db, app.nodes, req.params.id, { takeOver: req.body?.take_over === true }),
  );
  app.delete("/api/external/logins/:id", { schema: { params: IdParams } }, async (req, reply) => {
    await deleteLogin(db, app.nodes, req.params.id);
    return reply.code(204).send();
  });

  app.get("/api/env-series", { schema: { querystring: SeriesQuery } }, async (req) =>
    envSeriesFor(db, req.query, clockNow()),
  );
};
