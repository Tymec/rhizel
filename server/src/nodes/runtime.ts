import { SERVER_STATUS_TOPIC } from "@rhizel/protocol";
import type { MqttClient } from "mqtt";
import type { MqttConfig } from "../config.js";
import { type BrokerAdmin, createBrokerAdmin, ensureBrokerRoles, SERVER_USER } from "../ingest/broker.js";
import { connectMqtt } from "../ingest/mqtt.js";

/** The server's broker connection and node logins; null on app.nodes when MQTT_URL isn't set. */
export type NodesRuntime = {
  config: MqttConfig;
  client: MqttClient;
  broker: BrokerAdmin;
  /** Real nodes the broker has no login for (reconcile); cleared when a new password is made. */
  missingLogins: Set<string>;
  publish(topic: string, payload: string, opts?: { retain?: boolean }): Promise<void>;
  close(): Promise<void>;
};

export async function startNodesRuntime(config: MqttConfig, clientId = SERVER_USER): Promise<NodesRuntime> {
  await ensureBrokerRoles(config.url, config.adminPassword);
  const client = await connectMqtt(config.url, {
    clientId,
    username: SERVER_USER,
    password: config.adminPassword,
    reconnect: true,
    persistent: true,
    will: { topic: SERVER_STATUS_TOPIC, payload: Buffer.from("offline"), qos: 1, retain: true },
  });
  const broker = await createBrokerAdmin(client);
  const publish: NodesRuntime["publish"] = async (topic, payload, opts) => {
    await client.publishAsync(topic, payload, { qos: 1, retain: opts?.retain ?? false });
  };
  await publish(SERVER_STATUS_TOPIC, "online", { retain: true });
  return {
    config,
    client,
    broker,
    missingLogins: new Set(),
    publish,
    async close() {
      await publish(SERVER_STATUS_TOPIC, "offline", { retain: true }).catch(() => {});
      await client.endAsync();
    },
  };
}
