import {
  CameraConnectionSchema,
  CameraCreateSchema,
  CameraLiveTestSchema,
  CameraPatchSchema,
  CameraSaveSchema,
  CameraSpaceSchema,
  CameraTestSchema,
  TimelapseQuerySchema,
  TimelapseSaveSchema,
  todayIn,
} from "@rhizel/shared";
import type { FastifyReply, FastifyRequest } from "fastify";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { withIdempotency } from "../offline/idempotency.js";
import { removePhotoFiles } from "../photos/store.js";
import { timezoneFor } from "../settings/service.js";
import { CameraError } from "./error.js";
import { foundCameras } from "./found.js";
import { Viewer } from "./video.js";

const IdParams = z.object({ id: z.uuid() });
const FrameParams = IdParams.extend({ frame: z.string().max(64) });
const PictureParams = IdParams.extend({ picture: z.uuid() });

/** A camera's picture or state is never kept by a browser or the offline app. */
const PRIVATE = "private, no-store";
/** A timelapse picture never changes: the browser keeps it, so playing one again asks for nothing. */
const FOREVER = "private, max-age=31536000, immutable";
const sendPicture = (reply: FastifyReply, jpeg: Buffer, cache = PRIVATE) =>
  reply
    .type("image/jpeg")
    .header("cache-control", cache)
    .header("x-content-type-options", "nosniff")
    .header("content-length", jpeg.length)
    .send(jpeg);

/** Cameras. Name, place and scope are the equipment's own (gear routes), and never ask the camera. */
export const cameraRoutes: FastifyPluginAsyncZod = async (app) => {
  const { db, cameras, timelapse } = app;
  app.addHook("onRequest", async (_req, reply) => {
    reply.header("cache-control", PRIVATE);
  });

  app.get("/api/cameras/found", async (req) => ({
    cameras: await foundCameras(db, app.external.ingest, (ip) => cameras.allows(ip), req.log),
  }));
  app.post("/api/cameras/test", { schema: { body: CameraTestSchema } }, async (req, reply) =>
    sendPicture(reply, await cameras.test(req.body)),
  );
  app.post("/api/cameras/test-live", { schema: { body: CameraLiveTestSchema } }, async (req, reply) =>
    sendPicture(reply, await cameras.testLive(req.body)),
  );
  app.post("/api/cameras", { schema: { body: CameraCreateSchema } }, async (req, reply) =>
    reply.code(201).send(await cameras.create(req.body, todayIn(await timezoneFor(db, app.config)))),
  );

  app.get("/api/equipment/:id/camera", { schema: { params: IdParams } }, async (req) => cameras.detail(req.params.id));
  app.put("/api/equipment/:id/camera", { schema: { params: IdParams, body: CameraConnectionSchema } }, async (req) =>
    cameras.connect(req.params.id, req.body),
  );
  app.patch("/api/equipment/:id/camera", { schema: { params: IdParams, body: CameraPatchSchema } }, async (req) =>
    cameras.setOptions(req.params.id, req.body),
  );
  app.get("/api/equipment/:id/camera/live", { schema: { params: IdParams } }, async (req) =>
    cameras.look(req.params.id),
  );
  app.post("/api/equipment/:id/camera/try", { schema: { params: IdParams } }, async (req) =>
    cameras.look(req.params.id, true),
  );
  app.get("/api/equipment/:id/camera/frames/:frame", { schema: { params: FrameParams } }, async (req, reply) =>
    sendPicture(reply, await cameras.frame(req.params.id, req.params.frame)),
  );

  /** Who watches live; a new password ends those it logged out at once, as for /api/events. */
  const watching = new Map<Viewer, FastifyRequest["session"]>();
  app.auth.onChange(() => {
    for (const [viewer, session] of [...watching]) if (!app.auth.valid(session)) viewer.end();
  });
  // Open videos would hold a shutdown forever.
  app.addHook("preClose", async () => cameras.endLive());
  // No HEAD route: it would start a video for an answer without a body.
  app.get(
    "/api/equipment/:id/camera/stream",
    { exposeHeadRoute: false, schema: { params: IdParams } },
    async (req, reply) => {
      const viewer = new Viewer(reply.raw);
      watching.set(viewer, req.session);
      const leave = () => {
        watching.delete(viewer);
        cameras.stopWatching(viewer);
      };
      // Also while the camera is still being asked: then nobody waits for it any more.
      reply.raw.on("close", leave);
      reply.raw.on("error", leave);
      await cameras.watch(req.params.id, viewer);
      // Left, logged out or shut down meanwhile.
      if (viewer.ended || !app.auth.valid(req.session)) {
        leave();
        throw new CameraError("no_frames");
      }
      reply.hijack();
      viewer.start(/multipart\/mixed/i.test(req.headers.accept ?? ""));
    },
  );

  app.post(
    "/api/equipment/:id/camera/save",
    { schema: { params: IdParams, body: CameraSaveSchema } },
    async (req, reply) => {
      const { id } = req.params;
      const picture = await cameras.prepare(id, req.body.frame);
      const written: string[] = [];
      try {
        return await withIdempotency(
          db,
          req,
          reply,
          201,
          (ex) => cameras.savePicture(ex, id, picture, req.body, written),
          { at: picture?.at.toISOString() },
        );
      } catch (err) {
        await removePhotoFiles(app.config.photoDir, written);
        throw err;
      }
    },
  );

  app.get("/api/cameras/storage", async () => timelapse.storage.view());
  app.get("/api/equipment/:id/camera/space", { schema: { params: IdParams } }, async (req) =>
    timelapse.storage.space(req.params.id),
  );
  app.post("/api/equipment/:id/camera/space", { schema: { params: IdParams, body: CameraSpaceSchema } }, async (req) =>
    timelapse.storage.free(req.params.id, req.body.action),
  );
  app.get("/api/cameras/timelapses", async () => timelapse.all());
  app.get("/api/equipment/:id/camera/timelapse", { schema: { params: IdParams } }, async (req) =>
    timelapse.summary(req.params.id),
  );
  app.get(
    "/api/equipment/:id/camera/timelapse/pictures",
    { schema: { params: IdParams, querystring: TimelapseQuerySchema } },
    async (req) => timelapse.list(req.params.id, req.query),
  );
  app.get(
    "/api/equipment/:id/camera/timelapse/pictures/:picture",
    { schema: { params: PictureParams } },
    async (req, reply) =>
      sendPicture(reply, (await timelapse.picture(req.params.id, req.params.picture)).jpeg, FOREVER),
  );
  app.post(
    "/api/equipment/:id/camera/timelapse/pictures/:picture/save",
    { schema: { params: PictureParams, body: TimelapseSaveSchema } },
    async (req, reply) => {
      const { id } = req.params;
      const picture = await timelapse.prepare(id, req.params.picture);
      const written: string[] = [];
      try {
        return await withIdempotency(db, req, reply, 201, (ex) => timelapse.save(ex, id, picture, req.body, written));
      } catch (err) {
        await removePhotoFiles(app.config.photoDir, written);
        throw err;
      }
    },
  );
};
