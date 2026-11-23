import { CHANNELS, DiscordInputSchema, PushDeviceInputSchema, GotifyInputSchema, HealthchecksInputSchema, type Message, type NotifyView } from "@hydrocore/shared";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import type { Config } from "../config.js";
import type { Executor } from "../places/service.js";
import { channelViews, pingOn, readChannels, saveChannel, SendError, sendOn } from "./channels.js";
import { addDevice, listDevices, noDevices, sendPush, vapidKeys } from "./push.js";
import { pushDevice } from "../db/schema.js";
import { eq } from "drizzle-orm";
import { NotFoundError } from "../errors.js";

export const testMessage = (config: Config): Message => ({
  title: "Test from hydro-core",
  body: "If you can read this, notifications work.",
  url: `${config.publicBaseUrl.replace(/\/+$/, "")}/settings/notifications`,
  level: "normal",
  tag: "test",
});

export async function notifyView(db: Executor): Promise<NotifyView> {
  const ch = channelViews(await readChannels(db));
  const devices = await listDevices(db);
  const push = { public_key: (await vapidKeys(db)).publicKey, devices };
  return { ...ch, push, push_ready: (ch.gotify.enabled && !!ch.gotify.status.ok_at) || devices.some((d) => !!d.status.ok_at) };
}

export const notifyRoutes: FastifyPluginAsyncZod = async (app) => {
  const { db } = app;
  app.get("/api/notify", async () => notifyView(db));
  app.put("/api/notify/gotify", { schema: { body: GotifyInputSchema } }, async (req) => (await saveChannel(db, "gotify", req.body), notifyView(db)));
  app.put("/api/notify/discord", { schema: { body: DiscordInputSchema } }, async (req) => (await saveChannel(db, "discord", req.body), notifyView(db)));
  app.put("/api/notify/healthchecks", { schema: { body: HealthchecksInputSchema } }, async (req) => (await saveChannel(db, "healthchecks", req.body), notifyView(db)));
  const pushTest = async (deviceId?: string) => {
    const r = await sendPush(db, app.config, testMessage(app.config), deviceId);
    if (r === null) throw deviceId ? new NotFoundError("No such device") : noDevices();
    if (r !== "ok") throw new SendError(r);
  };
  app.post("/api/notify/push/devices", { schema: { body: PushDeviceInputSchema } }, async (req, reply) => reply.code(201).send({ id: await addDevice(db, req.body) }));
  app.delete("/api/notify/push/devices/:id", { schema: { params: z.object({ id: z.uuid() }) } }, async (req, reply) => {
    const rows = await db.delete(pushDevice).where(eq(pushDevice.id, req.params.id)).returning({ id: pushDevice.id });
    if (!rows.length) throw new NotFoundError("No such device");
    return reply.code(204).send();
  });
  app.post("/api/notify/push/devices/:id/test", { schema: { params: z.object({ id: z.uuid() }) } }, async (req, reply) => (await pushTest(req.params.id), reply.code(204).send()));
  app.post("/api/notify/push/test", async (_req, reply) => (await pushTest(), reply.code(204).send()));
  app.post("/api/notify/:channel/test", { schema: { params: z.object({ channel: z.enum(CHANNELS) }) } }, async (req, reply) => {
    const rows = await readChannels(db);
    const c = req.params.channel;
    if (c === "healthchecks") await pingOn(db, rows);
    else await sendOn(db, c, rows, testMessage(app.config));
    return reply.code(204).send();
  });
};
