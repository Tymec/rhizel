import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import type { MqttClient } from "mqtt";
import type { Db } from "../src/db/client.js";
import { SERVER_USER } from "../src/ingest/broker.js";
import { connectMqtt } from "../src/ingest/mqtt.js";

const CONTROL = "$CONTROL/dynamic-security/v1";

type Answer = { command: string; error?: string; data?: Record<string, unknown> };

/** Raw dynamic security commands as the server's admin login (tests only). */
export async function dynsec(url: string, adminPassword: string, commands: Record<string, unknown>[]) {
  const client = await connectMqtt(url, {
    clientId: `ext-test-admin-${randomUUID().slice(0, 8)}`,
    username: SERVER_USER,
    password: adminPassword,
  });
  try {
    const answers: Answer[] = [];
    for (const c of commands) answers.push(await ask(client, c));
    return answers;
  } finally {
    client.end(true);
  }
}

async function ask(client: MqttClient, command: Record<string, unknown>): Promise<Answer> {
  const correlationData = randomUUID();
  await client.subscribeAsync(`${CONTROL}/response`, { qos: 1 });
  return new Promise<Answer>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`no answer to ${String(command.command)}`)), 10_000);
    const on = (topic: string, payload: Buffer) => {
      if (topic !== `${CONTROL}/response`) return;
      const rs = (JSON.parse(payload.toString()) as { responses: (Answer & { correlationData?: string })[] }).responses;
      const r = rs.find((x) => x.correlationData === correlationData);
      if (!r) return;
      clearTimeout(timer);
      client.off("message", on);
      resolve(r);
    };
    client.on("message", on);
    client.publish(CONTROL, JSON.stringify({ commands: [{ ...command, correlationData }] }), { qos: 1 });
  });
}

export const EXT_TEST_PREFIX = "exttest/";
export const EXT_PUBLISHER = { username: "ext-test-publisher", password: "ext-test-publisher-pw" };

/** A login that may publish under `exttest/` only, like a device's broker login (idempotent). */
export async function ensureExtPublisher(url: string, adminPassword: string): Promise<void> {
  const answers = await dynsec(url, adminPassword, [
    { command: "createRole", rolename: "ext-test-publisher" },
    {
      command: "addRoleACL",
      rolename: "ext-test-publisher",
      acltype: "publishClientSend",
      topic: `${EXT_TEST_PREFIX}#`,
      allow: true,
    },
    {
      command: "createClient",
      username: EXT_PUBLISHER.username,
      password: EXT_PUBLISHER.password,
      roles: [{ rolename: "ext-test-publisher" }],
    },
  ]);
  for (const a of answers) if (a.error && !/already/i.test(a.error)) throw new Error(`Broker: ${a.error}`);
}

export async function connectPublisher(url: string): Promise<MqttClient> {
  return connectMqtt(url, { clientId: `ext-test-pub-${randomUUID().slice(0, 8)}`, ...EXT_PUBLISHER });
}

export async function addDevice(
  db: Db,
  d: { topic: string; name?: string; enabled?: boolean; staleAfterS?: number },
): Promise<string> {
  const rows = await db.execute<{ id: string }>(sql`
    insert into ext_device (name, topic, enabled, stale_after_s)
    values (${d.name ?? d.topic}, ${d.topic}, ${d.enabled ?? true}, ${d.staleAfterS ?? 7200})
    returning id`);
  return rows[0]!.id;
}

export async function addMapping(
  db: Db,
  m: {
    deviceId: string;
    metric: string;
    path?: string;
    target?: { type: string; id: string } | null;
    alertMin?: number | null;
    alertMax?: number | null;
  },
): Promise<string> {
  const rows = await db.execute<{ id: string }>(sql`
    insert into ext_mapping (device_id, path, metric, target_type, target_id, alert_min, alert_max)
    values (${m.deviceId}, ${m.path ?? ""}, ${m.metric}, ${m.target?.type ?? null}, ${m.target?.id ?? null},
      ${m.alertMin ?? null}, ${m.alertMax ?? null})
    returning id`);
  return rows[0]!.id;
}

/** Waits until `check` returns something truthy (polling), or fails after `ms`. */
export async function until<T>(
  check: () => Promise<T> | T,
  ms = 5000,
  what = "condition",
): Promise<NonNullable<T>> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await check();
    if (v) return v as NonNullable<T>;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 50));
  }
}
