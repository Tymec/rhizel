import {
  AppriseTargetInputSchema,
  AppriseTargetPatchSchema,
  covers,
  HeartbeatInputSchema,
  type Message,
  type NotifyView,
  PushDeviceInputSchema,
  PushDevicePatchSchema,
  PushResubscribeSchema,
  TOPIC_WORDS,
  TOPICS,
  type Topic,
} from "@rhizel/shared";
import { eq } from "drizzle-orm";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { record } from "../activity/record.js";
import type { Config } from "../config.js";
import type { Executor } from "../db/client.js";
import { pushDevice } from "../db/schema.js";
import { NotFoundError } from "../errors.js";
import {
  createTarget,
  deleteTarget,
  heartbeatView,
  listTargets,
  patchTarget,
  pingHeartbeat,
  readHeartbeat,
  SendError,
  saveHeartbeat,
  targetView,
  testTarget,
} from "./channels.js";
import { addDevice, listDevices, noDevices, resubscribeDevice, sendPush, setDeviceTopics, vapidKeys } from "./push.js";

/** A test, or one per category ("Test: Urgent"), sent whatever the destination receives. */
const testMessage = (config: Config, topic?: Topic): Message => ({
  title: topic ? `Test: ${TOPIC_WORDS[topic].label}` : "Test from Rhizel",
  body: topic
    ? `This is how ${TOPIC_WORDS[topic].label} notifications arrive.`
    : "If you can read this, notifications work.",
  url: `${config.publicBaseUrl.replace(/\/+$/, "")}/settings/notifications`,
  level: "normal",
  tag: "test",
  topic: "test",
});

async function notifyView(db: Executor, config: Config): Promise<NotifyView> {
  const targets = (await listTargets(db)).map(targetView);
  const devices = await listDevices(db);
  // Apprise services only count while the server can reach Apprise.
  const services = config.appriseUrl ? targets.filter((t) => t.enabled) : [];
  const alertsWork = [...services, ...devices].some((d) => !!d.status.ok_at && covers(d.topics, "urgent"));
  return {
    apprise: { available: !!config.appriseUrl },
    targets,
    push: { public_key: (await vapidKeys(db)).publicKey, devices },
    heartbeat: heartbeatView(await readHeartbeat(db)),
    push_ready: alertsWork,
  };
}

const Id = z.object({ id: z.uuid() });
const TestBody = z.object({ topic: z.enum(TOPICS).optional() }).nullish();

export const notifyRoutes: FastifyPluginAsyncZod = async (app) => {
  const { db, config } = app;
  const view = () => notifyView(db, config);
  app.get("/api/notify", view);

  app.post("/api/notify/targets", { schema: { body: AppriseTargetInputSchema } }, async (req, reply) =>
    reply.code(201).send(await db.transaction((tx) => createTarget(tx, config, req.body))),
  );
  app.patch("/api/notify/targets/:id", { schema: { params: Id, body: AppriseTargetPatchSchema } }, async (req) =>
    db.transaction((tx) => patchTarget(tx, req.params.id, req.body)),
  );
  app.delete("/api/notify/targets/:id", { schema: { params: Id } }, async (req, reply) => {
    await db.transaction((tx) => deleteTarget(tx, req.params.id));
    return reply.code(204).send();
  });
  app.post("/api/notify/targets/:id/test", { schema: { params: Id, body: TestBody } }, async (req, reply) => {
    await testTarget(db, config, req.params.id, testMessage(config, req.body?.topic));
    return reply.code(204).send();
  });

  app.put("/api/notify/heartbeat", { schema: { body: HeartbeatInputSchema } }, async (req) => {
    await saveHeartbeat(db, req.body);
    return view();
  });
  app.post("/api/notify/heartbeat/test", async (_req, reply) => {
    await pingHeartbeat(db, { once: true });
    return reply.code(204).send();
  });

  const pushTest = async (deviceId?: string, topic?: Topic) => {
    const r = await sendPush(db, config, testMessage(config, topic), { deviceId });
    if (r === null) throw deviceId ? new NotFoundError("No such device") : noDevices();
    if (r !== "ok") throw new SendError(r);
  };
  app.post("/api/notify/push/devices", { schema: { body: PushDeviceInputSchema } }, async (req, reply) =>
    reply.code(201).send({ id: await db.transaction((tx) => addDevice(tx, req.body)) }),
  );
  app.post("/api/notify/push/resubscribe", { schema: { body: PushResubscribeSchema } }, async (req, reply) => {
    if (!(await resubscribeDevice(db, req.body))) throw new NotFoundError("No such device");
    return reply.code(204).send();
  });
  app.patch("/api/notify/push/devices/:id", { schema: { params: Id, body: PushDevicePatchSchema } }, async (req) => {
    await db.transaction((tx) => setDeviceTopics(tx, req.params.id, req.body.topics));
    return (await listDevices(db)).find((d) => d.id === req.params.id)!;
  });
  app.delete("/api/notify/push/devices/:id", { schema: { params: Id } }, async (req, reply) => {
    await db.transaction(async (tx) => {
      const rows = await tx.delete(pushDevice).where(eq(pushDevice.id, req.params.id)).returning();
      if (!rows.length) throw new NotFoundError("No such device");
      await record(tx, {
        action: "push_device.delete",
        target: { type: "push_device", id: rows[0]!.id, label: rows[0]!.label },
      });
    });
    return reply.code(204).send();
  });
  app.post("/api/notify/push/devices/:id/test", { schema: { params: Id, body: TestBody } }, async (req, reply) => {
    await pushTest(req.params.id, req.body?.topic);
    return reply.code(204).send();
  });
  app.post("/api/notify/push/test", async (_req, reply) => {
    await pushTest();
    return reply.code(204).send();
  });
};
