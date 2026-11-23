import { CHANNELS, DiscordInputSchema, GotifyInputSchema, HealthchecksInputSchema, type Message, type NotifyView } from "@hydrocore/shared";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import type { Config } from "../config.js";
import type { Executor } from "../places/service.js";
import { channelViews, pingOn, readChannels, saveChannel, sendOn } from "./channels.js";

export const testMessage = (config: Config): Message => ({
  title: "Test from hydro-core",
  body: "If you can read this, notifications work.",
  url: `${config.publicBaseUrl.replace(/\/+$/, "")}/settings/notifications`,
  level: "normal",
  tag: "test",
});

export async function notifyView(db: Executor): Promise<NotifyView> {
  const ch = channelViews(await readChannels(db));
  return { ...ch, push: { public_key: "", devices: [] }, push_ready: ch.gotify.enabled && !!ch.gotify.status.ok_at };
}

export const notifyRoutes: FastifyPluginAsyncZod = async (app) => {
  const { db } = app;
  app.get("/api/notify", async () => notifyView(db));
  app.put("/api/notify/gotify", { schema: { body: GotifyInputSchema } }, async (req) => (await saveChannel(db, "gotify", req.body), notifyView(db)));
  app.put("/api/notify/discord", { schema: { body: DiscordInputSchema } }, async (req) => (await saveChannel(db, "discord", req.body), notifyView(db)));
  app.put("/api/notify/healthchecks", { schema: { body: HealthchecksInputSchema } }, async (req) => (await saveChannel(db, "healthchecks", req.body), notifyView(db)));
  app.post("/api/notify/:channel/test", { schema: { params: z.object({ channel: z.enum(CHANNELS) }) } }, async (req, reply) => {
    const rows = await readChannels(db);
    const c = req.params.channel;
    if (c === "healthchecks") await pingOn(db, rows);
    else await sendOn(db, c, rows, testMessage(app.config));
    return reply.code(204).send();
  });
};
