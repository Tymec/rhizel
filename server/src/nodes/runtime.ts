import { SERVER_STATUS_TOPIC } from "@rhizel/protocol";
import type { MqttClient } from "mqtt";
import type { MqttConfig } from "../config.js";
import type { Db, Tx } from "../db/client.js";
import { HttpError } from "../errors.js";
import { type BrokerAdmin, createBrokerAdmin, ensureBrokerRoles, SERVER_USER } from "../ingest/broker.js";
import { connectMqtt } from "../ingest/mqtt.js";
import { RpcRunner } from "./rpc.js";

/** The server's broker connection and node logins; null on app.nodes when MQTT_URL isn't set. */
export type NodesRuntime = {
  config: MqttConfig;
  client: MqttClient;
  broker: BrokerAdmin;
  rpc: RpcRunner;
  /** Real nodes the broker has no login for (reconcile); cleared when a new password is made. */
  missingLogins: Set<string>;
  publish(topic: string, payload: string, opts?: { retain?: boolean }): Promise<void>;
  close(): Promise<void>;
};

const BROKER_DOWN = "The broker isn't reachable right now. Try again in a moment.";
/** How long a publish may wait for the broker's acknowledgement. */
const PUBLISH_TIMEOUT_MS = 5000;

export async function startNodesRuntime(
  config: MqttConfig,
  clientId = SERVER_USER,
  onError: (err: Error) => void = () => {},
): Promise<NodesRuntime> {
  await ensureBrokerRoles(config.url, config.adminPassword);
  const client = await connectMqtt(config.url, {
    clientId,
    username: SERVER_USER,
    password: config.adminPassword,
    reconnect: true,
    persistent: true,
    will: { topic: SERVER_STATUS_TOPIC, payload: Buffer.from("offline"), qos: 1, retain: true },
    onError,
  });
  const broker = await createBrokerAdmin(client);
  const rpc = new RpcRunner();
  client.on("close", () => rpc.cancelAll());
  // While disconnected mqtt.js would queue a QoS 1 publish until the broker is back, holding the caller (and its
  // database transaction) open: fail at once instead, and give up after a few seconds without an acknowledgement.
  const publish: NodesRuntime["publish"] = async (topic, payload, opts) => {
    if (!client.connected) throw new HttpError(503, "unavailable", BROKER_DOWN);
    let timer: NodeJS.Timeout | undefined;
    try {
      await Promise.race([
        client.publishAsync(topic, payload, { qos: 1, retain: opts?.retain ?? false }),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new HttpError(503, "unavailable", BROKER_DOWN)), PUBLISH_TIMEOUT_MS);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  };
  await publish(SERVER_STATUS_TOPIC, "online", { retain: true });
  return {
    config,
    client,
    broker,
    rpc,
    missingLogins: new Set(),
    publish,
    async close() {
      rpc.cancelAll("Server shutting down.");
      await publish(SERVER_STATUS_TOPIC, "offline", { retain: true }).catch(() => {});
      await client.endAsync();
    },
  };
}

/**
 * Runs `work` in one transaction with its MQTT publishes held until the commit, so a node never gets config the
 * database then rolls back. A broker that is down still refuses at once (nothing is written). A publish failing
 * after the commit is thrown once every held one was tried: the change is saved, and repeating the request (or the
 * broker coming back, which resends every config) sends it again.
 */
export async function withHeldPublishes<T>(
  db: Db,
  rt: NodesRuntime,
  work: (tx: Tx, rt: NodesRuntime) => Promise<T>,
  /**
   * "ignore": a publish failing after the commit isn't thrown, for a change whose result must reach the caller (a
   * new password): the broker coming back resends every config.
   */
  opts: {
    afterCommit?: "throw" | "ignore";
    /** Runs once the transaction committed, before anything is published: a failing publish can't skip it. */
    committed?: (out: T) => Promise<unknown>;
  } = {},
): Promise<T> {
  const held: Parameters<NodesRuntime["publish"]>[] = [];
  const holding: NodesRuntime = {
    ...rt,
    publish: async (...args) => {
      if (!rt.client.connected) throw new HttpError(503, "unavailable", BROKER_DOWN);
      held.push(args);
    },
  };
  const out = await db.transaction((tx) => work(tx, holding));
  await opts.committed?.(out);
  let failed: unknown;
  for (const args of held) {
    try {
      await rt.publish(...args);
    } catch (err) {
      failed ??= err;
    }
  }
  if (failed !== undefined && opts.afterCommit !== "ignore") throw failed;
  return out;
}
