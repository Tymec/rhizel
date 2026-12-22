import {
  covers,
  type DeviceView,
  type Message,
  type PushDeviceInput,
  type PushResubscribe,
  type Topic,
  type Topics,
} from "@rhizel/shared";
import { eq, sql } from "drizzle-orm";
import * as webpush from "web-push";
import { changes, record } from "../activity/record.js";
import { clockNow } from "../clock.js";
import type { Config } from "../config.js";
import type { Executor } from "../db/client.js";
import { pushDevice, setting } from "../db/schema.js";
import { HttpError } from "../errors.js";

type Vapid = { publicKey: string; privateKey: string };

/** The VAPID key pair, made once and kept in the setting table (the private key never leaves the server). */
export async function vapidKeys(db: Executor): Promise<Vapid> {
  const read = async () =>
    (await db.select().from(setting).where(eq(setting.key, "vapid")))[0]?.value as Vapid | undefined;
  const have = await read();
  if (have) return have;
  await db.insert(setting).values({ key: "vapid", value: webpush.generateVAPIDKeys() }).onConflictDoNothing();
  return (await read())!;
}

/** web-push wants an https URL or a mailto: as the subject; a plain-http dev address gets a placeholder. */
const subjectOf = (config: Config) =>
  config.publicBaseUrl.startsWith("https://") ? config.publicBaseUrl : "mailto:rhizel@localhost";

export async function addDevice(db: Executor, input: PushDeviceInput): Promise<string> {
  const values = { endpoint: input.endpoint, p256dh: input.keys.p256dh, auth: input.keys.auth, label: input.label };
  const [row] = await db
    .insert(pushDevice)
    .values(values)
    .onConflictDoUpdate({
      target: pushDevice.endpoint,
      set: { p256dh: values.p256dh, auth: values.auth, label: values.label, okAt: null },
    })
    .returning({ id: pushDevice.id, inserted: sql<boolean>`xmax = 0` });
  // The same browser registering again updates its row; only a new device is an entry.
  if (row!.inserted)
    await record(db, {
      action: "push_device.create",
      target: { type: "push_device", id: row!.id, label: input.label },
    });
  return row!.id;
}

/**
 * Moves a device to the subscription the browser replaced its old one with. When the new one is already registered
 * the old row just goes. False when the old endpoint isn't known.
 */
export async function resubscribeDevice(db: Executor, input: PushResubscribe): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [old] = await tx
      .select({ id: pushDevice.id })
      .from(pushDevice)
      .where(eq(pushDevice.endpoint, input.old_endpoint));
    if (!old) return false;
    if (input.endpoint === input.old_endpoint) {
      await tx
        .update(pushDevice)
        .set({ p256dh: input.keys.p256dh, auth: input.keys.auth, okAt: null })
        .where(eq(pushDevice.id, old.id));
      return true;
    }
    const [taken] = await tx
      .select({ id: pushDevice.id })
      .from(pushDevice)
      .where(eq(pushDevice.endpoint, input.endpoint));
    if (taken) await tx.delete(pushDevice).where(eq(pushDevice.id, old.id));
    else
      await tx
        .update(pushDevice)
        .set({
          endpoint: input.endpoint,
          p256dh: input.keys.p256dh,
          auth: input.keys.auth,
          okAt: null,
          error: null,
          errorAt: null,
        })
        .where(eq(pushDevice.id, old.id));
    return true;
  });
}

export async function listDevices(db: Executor): Promise<DeviceView[]> {
  const rows = await db.select().from(pushDevice).orderBy(pushDevice.createdAt);
  return rows.map((r) => ({
    id: r.id,
    label: r.label,
    created_at: r.createdAt.toISOString(),
    topics: r.topics as Topics,
    status: { ok_at: r.okAt?.toISOString() ?? null, error: r.error, error_at: r.errorAt?.toISOString() ?? null },
  }));
}

/** Whether a destination with these topics gets the message; not when it gets the `unless` topic too. */
export const wants = (topics: readonly string[], m: Message, unless?: Topic): boolean =>
  covers(topics, m.topic) && !(unless && covers(topics, unless));

/**
 * Sends to every device (or one). A device whose push service says it's gone (404/410) is removed.
 * "ok" when any device got it, else the first error; null when there are no devices.
 */
export async function sendPush(
  db: Executor,
  config: Config,
  m: Message,
  { deviceId, unless }: { deviceId?: string; unless?: Topic } = {},
): Promise<"ok" | string | null> {
  // A test goes to the devices asked for whatever their topics; anything else only where the topics cover it.
  const all = deviceId
    ? await db.select().from(pushDevice).where(eq(pushDevice.id, deviceId))
    : await db.select().from(pushDevice);
  const devices = m.topic === "test" ? all : all.filter((d) => wants(d.topics as string[], m, unless));
  if (!devices.length) return null;
  const vapid = await vapidKeys(db);
  const payload = JSON.stringify({ title: m.title, body: m.body, url: m.url, tag: m.tag, actions: m.actions });
  const results = await Promise.all(
    devices.map(async (d) => {
      // web-push builds the encrypted request; fetch sends it (same timeout and errors as the other channels).
      const req = webpush.generateRequestDetails(
        { endpoint: d.endpoint, keys: { p256dh: d.p256dh, auth: d.auth } },
        payload,
        {
          vapidDetails: { subject: subjectOf(config), ...vapid },
          TTL: 43_200,
          urgency: m.level === "warning" ? "high" : "normal",
        },
      );
      let status: number | null = null;
      try {
        const res = await fetch(req.endpoint, {
          method: req.method,
          headers: req.headers as Record<string, string>,
          body: req.body as Buffer,
          signal: AbortSignal.timeout(10_000),
        });
        await res.body?.cancel();
        status = res.status;
      } catch {
        status = null;
      }
      if (status !== null && status >= 200 && status < 300) {
        await db
          .update(pushDevice)
          .set({ okAt: clockNow(), error: null, errorAt: null })
          .where(eq(pushDevice.id, d.id));
        return "ok";
      }
      if (status === 404 || status === 410) {
        await db.delete(pushDevice).where(eq(pushDevice.id, d.id));
        return "The push service says this device is gone";
      }
      const error = status ? `The push service answered ${status}` : "Couldn't reach the push service";
      await db.update(pushDevice).set({ error, errorAt: clockNow() }).where(eq(pushDevice.id, d.id));
      return error;
    }),
  );
  return results.includes("ok") ? "ok" : results[0]!;
}

export const noDevices = () => new HttpError(400, "invalid_input", "Turn on push on a device first");

export async function setDeviceTopics(db: Executor, id: string, topics: Topics): Promise<void> {
  const [old] = await db.select().from(pushDevice).where(eq(pushDevice.id, id));
  if (!old) throw new HttpError(404, "not_found", "No such device");
  await db.update(pushDevice).set({ topics }).where(eq(pushDevice.id, id));
  const diff = changes({ topics: old.topics }, { topics }, ["topics"]);
  if (diff)
    await record(db, {
      action: "push_device.update",
      target: { type: "push_device", id, label: old.label },
      data: { changes: diff },
    });
}
