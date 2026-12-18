import { randomUUID } from "node:crypto";
import type { MqttClient } from "mqtt";
import { connectMqtt } from "./mqtt.js";

const CONTROL = "$CONTROL/dynamic-security/v1";
const NODE_ROLE = "rhizel-node";
const SERVER_ROLE = "rhizel-server-role";
export const SERVER_USER = "rhizel-server";

type Acl = { acltype: "publishClientSend" | "subscribePattern"; topic: string; allow: true };
const allow = (acltype: Acl["acltype"], topic: string): Acl => ({ acltype, topic, allow: true });

/**
 * One fixed rule set for every node (03 §1): `%u` is the node's own id (its login). A node writes only its own
 * topics and never the server's (set, cmd, config/desired); it reads its own set/cmd/config and everyone's
 * state, safety, status and jobs (interlocks, liveness).
 */
const NODE_ACLS: Acl[] = [
  ...["status", "meta", "e/+/state", "safety", "event", "job/+", "config/reported", "cmd/result"].map((t) =>
    allow("publishClientSend", `rhizel/%u/${t}`),
  ),
  ...["e/+/set", "cmd", "config/desired"].map((t) => allow("subscribePattern", `rhizel/%u/${t}`)),
  ...["e/+/state", "safety", "status", "job/+"].map((t) => allow("subscribePattern", `rhizel/+/${t}`)),
];
/**
 * The server reads everything and writes what only it may write. `#` is for external devices (any topic a user
 * maps; `#` never matches `$` topics), read on the server's second connection.
 */
const SERVER_ACLS: Acl[] = [
  allow("subscribePattern", "rhizel/#"),
  allow("subscribePattern", "#"),
  ...["config/desired", "e/+/set", "cmd", "job/+"].map((t) => allow("publishClientSend", `rhizel/+/${t}`)),
  allow("publishClientSend", "rhizel/server/status"),
];

/** Marks the broker logins of simulated nodes (with the instance that made them), for reconcile. */
export const simulatedTextname = (instance: string) => `Rhizel simulated node ${instance}`;

export interface BrokerAdmin {
  /** `simulatedBy`: the instance id of the Rhizel that simulates this node. */
  createNode(id: string, password: string, opts?: { simulatedBy?: string }): Promise<void>;
  /** null when there's no such login. */
  getClient(id: string): Promise<{ textname: string | null; roles: string[] } | null>;
  setPassword(id: string, password: string): Promise<void>;
  /** The login's display name, which marks which Rhizel made it (external logins: take-over, MQ). */
  setClientTextname(id: string, textname: string): Promise<void>;
  deleteNode(id: string): Promise<void>;
  listClients(): Promise<string[]>;
  /** Any login with the roles named (external device logins, MQ). */
  createClient(username: string, password: string, opts: { roles: string[]; textname?: string }): Promise<void>;
  deleteClient(username: string): Promise<void>;
  /** "Already exists" is fine. */
  createRole(rolename: string): Promise<void>;
  /** "No such role" is fine. Its logins lose what it allowed. */
  deleteRole(rolename: string): Promise<void>;
  /** null when there's no such role. */
  getRoleAcls(rolename: string): Promise<RoleAcl[] | null>;
  /** Changing a role's rules makes the broker disconnect the logins that have it (once). */
  addRoleAcl(rolename: string, acl: RoleAcl): Promise<void>;
  removeRoleAcl(rolename: string, acl: RoleAcl): Promise<void>;
  /** Gives a login a role ("already" is fine). */
  addClientRole(username: string, rolename: string): Promise<void>;
  removeClientRole(username: string, rolename: string): Promise<void>;
}

export type RoleAcl = { acltype: string; topic: string; allow?: boolean };

type Command = Record<string, unknown> & { command: string };
type Response = { command: string; error?: string; data?: Record<string, unknown> };

type Sender = (commands: Command[]) => Promise<Response[]>;

/**
 * Request/response over the dynamic security control topic. Every admin login gets every answer, so each command
 * carries its own `correlationData`, which the plugin echoes back.
 */
async function controlChannel(client: MqttClient, timeoutMs: number): Promise<Sender> {
  const pending = new Map<string, (r: Response) => void>();
  const failing = new Map<string, (err: Error) => void>();
  // A dropped connection loses its answers: fail what waits at once instead of after the timeout.
  client.on("close", () => {
    for (const fail of [...failing.values()]) fail(new BrokerClosedError());
  });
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
      const settle = () => {
        clearTimeout(timer);
        pending.delete(correlationData);
        failing.delete(correlationData);
      };
      const fail = (err: Error) => {
        settle();
        reject(err);
      };
      const timer = setTimeout(() => fail(new Error("The broker didn't answer")), timeoutMs);
      pending.set(correlationData, (r) => {
        settle();
        resolve(r);
      });
      failing.set(correlationData, fail);
      if (client.disconnecting || client.disconnected) return fail(new BrokerClosedError());
      client.publish(CONTROL, JSON.stringify({ commands: [{ ...c, correlationData }] }), { qos: 1 }, (err) => {
        if (err) fail(err);
      });
    });
  return (commands) => Promise.all(commands.map(ask));
}

/** The connection to the broker closed while a command waited (the plugin disconnects a login whose role changed). */
class BrokerClosedError extends Error {
  constructor() {
    super("The broker closed the connection");
  }
}

/**
 * Makes the node and server roles once per broker (idempotent: "already exists" is fine). Runs on its own short
 * connections: giving the server's login its role, or a new rule to that role (an older broker being upgraded),
 * makes the plugin disconnect that login right after it answers. Each pass is idempotent, so a disconnected pass
 * starts again on a new connection and goes past what is already done; one pass per change at most.
 */
export async function ensureBrokerRoles(url: string, adminPassword: string, timeoutMs = 10_000): Promise<void> {
  const passes = NODE_ACLS.length + SERVER_ACLS.length + 4;
  for (let pass = 1; ; pass++) {
    try {
      await ensureRolesOnce(url, adminPassword, timeoutMs);
      return;
    } catch (err) {
      if (!(err instanceof BrokerClosedError) || pass >= passes) throw err;
    }
  }
}

async function ensureRolesOnce(url: string, adminPassword: string, timeoutMs: number): Promise<void> {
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
      const c = r.data?.client as { textname?: string; roles?: { rolename: string }[] } | undefined;
      return { textname: c?.textname ?? null, roles: (c?.roles ?? []).map((x) => x.rolename) };
    },
    async setPassword(id, password) {
      await one({ command: "setClientPassword", username: id, password });
    },
    async setClientTextname(id, textname) {
      await one({ command: "modifyClient", username: id, textname });
    },
    async deleteNode(id) {
      await one({ command: "deleteClient", username: id });
    },
    async createClient(username, password, opts) {
      await one({
        command: "createClient",
        username,
        password,
        roles: opts.roles.map((rolename) => ({ rolename })),
        ...(opts.textname && { textname: opts.textname }),
      });
    },
    async deleteClient(username) {
      await one({ command: "deleteClient", username });
    },
    async createRole(rolename) {
      const [r] = await send([{ command: "createRole", rolename }]);
      if (r?.error && !/already/i.test(r.error)) throw new Error(`Broker: ${r.error}`);
    },
    async deleteRole(rolename) {
      const [r] = await send([{ command: "deleteRole", rolename }]);
      if (r?.error && !/not found|doesn't exist|does not exist/i.test(r.error)) throw new Error(`Broker: ${r.error}`);
    },
    async getRoleAcls(rolename) {
      const [r] = await send([{ command: "getRole", rolename }]);
      if (!r || r.error) return null;
      return ((r.data?.role as { acls?: RoleAcl[] } | undefined)?.acls ?? []).map((a) => ({
        acltype: a.acltype,
        topic: a.topic,
        allow: a.allow,
      }));
    },
    async addRoleAcl(rolename, acl) {
      const [r] = await send([{ command: "addRoleACL", rolename, allow: true, ...acl }]);
      if (r?.error && !/already/i.test(r.error)) throw new Error(`Broker: ${r.error}`);
    },
    async removeRoleAcl(rolename, acl) {
      await one({ command: "removeRoleACL", rolename, acltype: acl.acltype, topic: acl.topic });
    },
    async addClientRole(username, rolename) {
      const [r] = await send([{ command: "addClientRole", username, rolename }]);
      if (r?.error && !/already/i.test(r.error)) throw new Error(`Broker: ${r.error}`);
    },
    async removeClientRole(username, rolename) {
      await one({ command: "removeClientRole", username, rolename });
    },
    async listClients() {
      const r = await one({ command: "listClients" });
      return ((r.data?.clients as (string | { username: string })[]) ?? []).map((c) =>
        typeof c === "string" ? c : c.username,
      );
    },
  };
}
