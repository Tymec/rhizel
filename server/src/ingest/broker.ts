import { randomUUID } from "node:crypto";
import type { MqttClient } from "mqtt";
import { connectMqtt } from "./mqtt.js";

const CONTROL = "$CONTROL/dynamic-security/v1";
export const NODE_ROLE = "rhizel-node";
export const SERVER_ROLE = "rhizel-server-role";
export const SERVER_USER = "rhizel-server";

type Acl = { acltype: "publishClientSend" | "subscribePattern"; topic: string; allow: true };
const allow = (acltype: Acl["acltype"], topic: string): Acl => ({ acltype, topic, allow: true });

/**
 * One fixed rule set for every node (03 §1): `%u` is the node's own id (its login). A node writes only its own
 * topics and never the server's (set, cmd, config/desired); it reads its own set/cmd/config and everyone's
 * state, safety, status and jobs (interlocks, liveness).
 */
export const NODE_ACLS: Acl[] = [
  ...["status", "meta", "e/+/state", "safety", "event", "job/+", "config/reported", "cmd/result"].map((t) =>
    allow("publishClientSend", `rhizel/%u/${t}`),
  ),
  ...["e/+/set", "cmd", "config/desired"].map((t) => allow("subscribePattern", `rhizel/%u/${t}`)),
  ...["e/+/state", "safety", "status", "job/+"].map((t) => allow("subscribePattern", `rhizel/+/${t}`)),
];
/** The server reads everything and writes what only it may write. */
export const SERVER_ACLS: Acl[] = [
  allow("subscribePattern", "rhizel/#"),
  ...["config/desired", "e/+/set", "cmd", "job/+"].map((t) => allow("publishClientSend", `rhizel/+/${t}`)),
  allow("publishClientSend", "rhizel/server/status"),
];

/** Marks the broker logins of simulated nodes (with the instance that made them), for reconcile. */
export const simulatedTextname = (instance: string) => `Rhizel simulated node ${instance}`;

export interface BrokerAdmin {
  /** `simulatedBy`: the instance id of the Rhizel that simulates this node. */
  createNode(id: string, password: string, opts?: { simulatedBy?: string }): Promise<void>;
  /** null when there's no such login. */
  getClient(id: string): Promise<{ textname: string | null } | null>;
  setPassword(id: string, password: string): Promise<void>;
  deleteNode(id: string): Promise<void>;
  listClients(): Promise<string[]>;
}

type Command = Record<string, unknown> & { command: string };
type Response = { command: string; error?: string; data?: Record<string, unknown> };

type Sender = (commands: Command[]) => Promise<Response[]>;

/**
 * Request/response over the dynamic security control topic. Every admin login gets every answer, so each command
 * carries its own `correlationData`, which the plugin echoes back.
 */
async function controlChannel(client: MqttClient, timeoutMs: number): Promise<Sender> {
  const pending = new Map<string, (r: Response) => void>();
  client.on("message", (topic, payload) => {
    if (topic !== `${CONTROL}/response`) return;
    let responses: (Response & { correlationData?: string })[] = [];
    try {
      responses = (JSON.parse(payload.toString()) as { responses: typeof responses }).responses ?? [];
    } catch {
      return;
    }
    for (const r of responses) {
      const done = r.correlationData ? pending.get(r.correlationData) : undefined;
      if (done) done(r);
    }
  });
  await client.subscribeAsync(`${CONTROL}/response`, { qos: 1 });

  const ask = (c: Command) =>
    new Promise<Response>((resolve, reject) => {
      const correlationData = randomUUID();
      const timer = setTimeout(() => {
        pending.delete(correlationData);
        reject(new Error("The broker didn't answer"));
      }, timeoutMs);
      pending.set(correlationData, (r) => {
        clearTimeout(timer);
        pending.delete(correlationData);
        resolve(r);
      });
      client.publish(CONTROL, JSON.stringify({ commands: [{ ...c, correlationData }] }), { qos: 1 }, (err) => {
        if (!err) return;
        clearTimeout(timer);
        pending.delete(correlationData);
        reject(err);
      });
    });
  return (commands) => Promise.all(commands.map(ask));
}

/**
 * Makes the node and server roles once per broker (idempotent: "already exists" is fine). Runs on its own short
 * connection: giving the server's login its role makes the plugin disconnect that login, once.
 */
export async function ensureBrokerRoles(url: string, adminPassword: string, timeoutMs = 10_000): Promise<void> {
  const client = await connectMqtt(url, {
    clientId: `rhizel-setup-${randomUUID().slice(0, 8)}`,
    username: SERVER_USER,
    password: adminPassword,
  });
  try {
    const send = await controlChannel(client, timeoutMs);
    const ensure = async (c: Command) => {
      const [r] = await send([c]);
      if (r?.error && !/already/i.test(r.error)) throw new Error(`Broker: ${r.error}`);
      return r && !r.error;
    };
    for (const [role, acls] of [
      [NODE_ROLE, NODE_ACLS],
      [SERVER_ROLE, SERVER_ACLS],
    ] as const) {
      await ensure({ command: "createRole", rolename: role });
      for (const acl of acls) await ensure({ command: "addRoleACL", rolename: role, ...acl });
    }
    // Last, and only once (a second add is an error): the broker disconnects this login right after it answers.
    const [me] = await send([{ command: "getClient", username: SERVER_USER }]);
    const roles = ((me?.data?.client as { roles?: { rolename: string }[] } | undefined)?.roles ?? []).map(
      (r) => r.rolename,
    );
    if (!roles.includes(SERVER_ROLE))
      await ensure({ command: "addClientRole", username: SERVER_USER, rolename: SERVER_ROLE });
  } finally {
    client.end(true);
  }
}

/** Node logins, as the server's admin login. Call ensureBrokerRoles before connecting `client`. */
export async function createBrokerAdmin(client: MqttClient, timeoutMs = 10_000): Promise<BrokerAdmin> {
  const send = await controlChannel(client, timeoutMs);
  const one = async (c: Command): Promise<Response> => {
    const [r] = await send([c]);
    if (!r) throw new Error("The broker didn't answer");
    if (r.error) throw new Error(`Broker: ${r.error}`);
    return r;
  };
  return {
    async createNode(id, password, opts) {
      await one({
        command: "createClient",
        username: id,
        password,
        roles: [{ rolename: NODE_ROLE }],
        ...(opts?.simulatedBy && { textname: simulatedTextname(opts.simulatedBy) }),
      });
    },
    async getClient(id) {
      const [r] = await send([{ command: "getClient", username: id }]);
      if (!r || r.error) return null;
      return { textname: ((r.data?.client as { textname?: string } | undefined)?.textname as string) ?? null };
    },
    async setPassword(id, password) {
      await one({ command: "setClientPassword", username: id, password });
    },
    async deleteNode(id) {
      await one({ command: "deleteClient", username: id });
    },
    async listClients() {
      const r = await one({ command: "listClients" });
      return ((r.data?.clients as (string | { username: string })[]) ?? []).map((c) =>
        typeof c === "string" ? c : c.username,
      );
    },
  };
}
