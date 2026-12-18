import { randomUUID } from "node:crypto";
import type { ExternalView, ExtLoginMadeView } from "@rhizel/shared";
import { sql } from "drizzle-orm";
import type { MqttClient } from "mqtt";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { loginTextname } from "../src/external/logins.js";
import { SERVER_USER } from "../src/ingest/broker.js";
import { connectMqtt } from "../src/ingest/mqtt.js";
import { instanceId } from "../src/settings/service.js";
import { careApi } from "./careHelpers.js";
import { dynsec, until } from "./extHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";

/** Device broker logins against a real Mosquitto: what each login may publish and read, and reconcile. */

let t: TestApp;
let watcher: MqttClient;
const heard: { topic: string; text: string }[] = [];
const { api, ok } = careApi(() => t);
const clients: MqttClient[] = [];
// Prefixes unique to this run: the broker is shared by every test file.
const run = randomUUID().slice(0, 6);
const pre = (name: string) => `logintest-${run}/${name}`;

const connectAs = async (username: string, password: string) => {
  const c = await connectMqtt(inject("mqttUrl"), {
    clientId: `logintest-${randomUUID().slice(0, 8)}`,
    username,
    password,
  });
  clients.push(c);
  return c;
};
const login = (name: string, prefixes: string[]) =>
  ok("POST", "/api/external/logins", { name, prefixes }, 201) as Promise<ExtLoginMadeView>;
const hears = (topic: string, text: string) =>
  until(() => heard.some((h) => h.topic === topic && h.text === text), 5000, `${topic} ${text}`);
const quiet = async (topic: string, ms = 800) => {
  await new Promise((r) => setTimeout(r, ms));
  return !heard.some((h) => h.topic === topic);
};

beforeAll(async () => {
  t = await makeTestApp({ nodes: true });
  watcher = await connectMqtt(inject("mqttUrl"), {
    clientId: `logintest-watch-${run}`,
    username: SERVER_USER,
    password: inject("mqttAdminPassword"),
  });
  watcher.on("message", (topic, payload) => heard.push({ topic, text: payload.toString() }));
  await watcher.subscribeAsync([`logintest-${run}/#`, `rhizel/rz-logintest-${run}/#`], { qos: 0 });
});
afterAll(async () => {
  for (const c of clients) c.end(true);
  watcher?.end(true);
  await t?.close();
});

describe("device broker logins", () => {
  it("makes a login that publishes and subscribes under its prefix only", async () => {
    const made = await login("Shelly plugs", [pre("plugs")]);
    expect(made.password).toMatch(/^[2-9A-HJKMNP-Z]{24}$/);
    expect(made.login).toMatchObject({ username: "ext-shelly-plugs", needs_password: false, prefixes: [pre("plugs")] });

    const dev = await connectAs(made.login.username, made.password);
    dev.publish(`${pre("plugs")}/kitchen/power`, "12.5", { qos: 0 });
    await hears(`${pre("plugs")}/kitchen/power`, "12.5");
    // The prefix itself, too (`p/#` matches `p`).
    dev.publish(pre("plugs"), "root", { qos: 0 });
    await hears(pre("plugs"), "root");

    // Never a node's topic, and no other prefix.
    dev.publish(`rhizel/rz-logintest-${run}/s`, "spoof", { qos: 0 });
    dev.publish(`${pre("other")}/x`, "elsewhere", { qos: 0 });
    expect(await quiet(`rhizel/rz-logintest-${run}/s`)).toBe(true);
    expect(await quiet(`${pre("other")}/x`, 100)).toBe(true);

    // Subscribing to rhizel/# is refused; under its prefix works.
    const got: string[] = [];
    dev.on("message", (topic) => got.push(topic));
    await expect(dev.subscribeAsync("rhizel/#", { qos: 0 })).rejects.toThrow(/Not authorized/);
    const [granted] = await dev.subscribeAsync(`${pre("plugs")}/cmnd/#`, { qos: 0 });
    expect(granted!.qos).toBe(0);
    // The server's own login only publishes rhizel/…: a second device on the same login sends the command.
    watcher.publish(`rhizel/rz-logintest-${run}/cmd`, "x", { qos: 0 });
    const other = await connectAs(made.login.username, made.password);
    other.publish(`${pre("plugs")}/cmnd/power`, "ON", { qos: 0 });
    await until(() => got.includes(`${pre("plugs")}/cmnd/power`), 5000, "own command");
    expect(got.filter((x) => x.startsWith("rhizel/"))).toEqual([]);
  });

  it("gives clashing names a suffix", async () => {
    const a = await login("Clash", [pre("clash-a")]);
    const b = await login("Clash", [pre("clash-b")]);
    expect(a.login.username).toBe("ext-clash");
    expect(b.login.username).toBe("ext-clash-2");
  });

  it("a new password works and the old one stops working", async () => {
    const made = await login("Rotate", [pre("rotate")]);
    const { password } = (await ok("POST", `/api/external/logins/${made.login.id}/password`)) as { password: string };
    expect(password).not.toBe(made.password);
    await expect(connectAs(made.login.username, made.password)).rejects.toThrow();
    const dev = await connectAs(made.login.username, password);
    expect(dev.connected).toBe(true);
  });

  it("deleting a login disconnects its devices and removes it from the broker", async () => {
    const made = await login("Gone", [pre("gone")]);
    const dev = await connectAs(made.login.username, made.password);
    const closed = new Promise<void>((r) => dev.once("close", () => r()));
    await ok("DELETE", `/api/external/logins/${made.login.id}`, undefined, 204);
    await closed;
    await expect(connectAs(made.login.username, made.password)).rejects.toThrow();
    const [role] = await dynsec(inject("mqttUrl"), inject("mqttAdminPassword"), [
      { command: "getRole", rolename: `rhizel-ext-${made.login.id}` },
    ]);
    expect(role!.error).toBeTruthy();
  });

  it("changing the prefixes takes effect (the devices reconnect once)", async () => {
    const made = await login("Move", [pre("move-old")]);
    const changed = (await ok("PATCH", `/api/external/logins/${made.login.id}`, {
      prefixes: [pre("move-new")],
    })) as { prefixes: string[] };
    expect(changed.prefixes).toEqual([pre("move-new")]);
    const dev = await connectAs(made.login.username, made.password);
    dev.publish(`${pre("move-new")}/a`, "new", { qos: 0 });
    dev.publish(`${pre("move-old")}/a`, "old", { qos: 0 });
    await hears(`${pre("move-new")}/a`, "new");
    expect(await quiet(`${pre("move-old")}/a`)).toBe(true);
    // A rename alone doesn't touch the broker.
    await ok("PATCH", `/api/external/logins/${made.login.id}`, { name: "Moved" });
  });

  it("refuses bad prefixes", async () => {
    for (const p of ["rhizel", "Rhizel/x", "$SYS", "a/+", "a/#", "a/", "a%u"]) {
      const res = await api("POST", "/api/external/logins", { name: "Bad", prefixes: [p] });
      expect(res.statusCode, p).toBe(400);
    }
    expect((await api("POST", "/api/external/logins", { name: "None", prefixes: [] })).statusCode).toBe(400);
  });

  it("reconcile flags a lost login, deletes this instance's orphan and leaves others alone", async () => {
    const instance = await instanceId(t.db);
    const lost = await login("Lost", [pre("lost")]);
    const orphan = `ext-orphan-${run}`;
    const foreign = `ext-foreign-${run}`;
    const nodeLike = `rz-logintest-${run}`;
    const answers = await dynsec(inject("mqttUrl"), inject("mqttAdminPassword"), [
      { command: "deleteClient", username: lost.login.username },
      { command: "createClient", username: orphan, password: "x", textname: loginTextname(instance) },
      { command: "createClient", username: foreign, password: "x", textname: loginTextname("another-instance") },
      { command: "createClient", username: nodeLike, password: "x" },
    ]);
    for (const a of answers) expect(a.error).toBeUndefined();

    await t.app.external.reconcileLogins();

    const view = (await ok("GET", "/api/external")) as ExternalView;
    expect(view.logins.find((l) => l.id === lost.login.id)).toMatchObject({
      needs_password: true,
      password_set_at: null,
    });
    const [o, f, n] = await dynsec(inject("mqttUrl"), inject("mqttAdminPassword"), [
      { command: "getClient", username: orphan },
      { command: "getClient", username: foreign },
      { command: "getClient", username: nodeLike },
    ]);
    expect(o!.error).toBeTruthy();
    expect(f!.error).toBeUndefined();
    expect(n!.error).toBeUndefined();

    // A new password makes the lost login again.
    const { password } = (await ok("POST", `/api/external/logins/${lost.login.id}/password`)) as { password: string };
    const dev = await connectAs(lost.login.username, password);
    dev.publish(`${pre("lost")}/x`, "back", { qos: 0 });
    await hears(`${pre("lost")}/x`, "back");
    const again = (await ok("GET", "/api/external")) as ExternalView;
    expect(again.logins.find((l) => l.id === lost.login.id)!.needs_password).toBe(false);

    await dynsec(inject("mqttUrl"), inject("mqttAdminPassword"), [
      { command: "deleteClient", username: foreign },
      { command: "deleteClient", username: nodeLike },
    ]);
  });

  it("a reconcile while a login is being made never deletes it", async () => {
    const broker = t.app.nodes!.broker;
    const original = broker.createClient.bind(broker);
    let made!: () => void;
    const madeOnBroker = new Promise<void>((r) => (made = r));
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    // The broker login exists, the row isn't committed yet: the moment a reconcile used to delete it as an orphan.
    broker.createClient = async (...args) => {
      await original(...args);
      made();
      await gate;
    };
    try {
      const creating = login("Racing", [pre("race")]);
      await madeOnBroker;
      const reconciling = t.app.external.reconcileLogins();
      await new Promise((r) => setTimeout(r, 300));
      release();
      const [created] = await Promise.all([creating, reconciling]);
      const dev = await connectAs(created.login.username, created.password);
      expect(dev.connected).toBe(true);
      const view = (await ok("GET", "/api/external")) as ExternalView;
      expect(view.logins.find((l) => l.id === created.login.id)!.needs_password).toBe(false);
    } finally {
      broker.createClient = original;
      release();
    }
  });

  it("a broker that refuses the new login leaves no role behind", async () => {
    const broker = t.app.nodes!.broker;
    const createClient = broker.createClient.bind(broker);
    const createRole = broker.createRole.bind(broker);
    const roles: string[] = [];
    broker.createRole = async (rolename) => {
      roles.push(rolename);
      await createRole(rolename);
    };
    broker.createClient = async () => {
      throw new Error("refused");
    };
    try {
      const res = await api("POST", "/api/external/logins", { name: "Refused", prefixes: [pre("refused")] });
      expect(res.statusCode).toBe(503);
    } finally {
      broker.createClient = createClient;
      broker.createRole = createRole;
    }
    expect(roles).toHaveLength(1);
    const [role] = await dynsec(inject("mqttUrl"), inject("mqttAdminPassword"), [
      { command: "getRole", rolename: roles[0]! },
    ]);
    expect(role!.error).toBeTruthy();
  });

  it("a login another Rhizel holds is flagged and taken over only with the grower's yes", async () => {
    const instance = await instanceId(t.db);
    const held = await login("Held", [pre("held")]);
    const otherRole = `rhizel-ext-${randomUUID()}`;
    const user = held.login.username;
    // Another Rhizel on the same broker made this username (a restore onto a new Rhizel sharing the old broker).
    const setup = await dynsec(inject("mqttUrl"), inject("mqttAdminPassword"), [
      { command: "modifyClient", username: user, textname: loginTextname("another-instance") },
      { command: "createRole", rolename: otherRole },
      { command: "addClientRole", username: user, rolename: otherRole },
    ]);
    for (const a of setup) expect(a.error).toBeUndefined();

    await t.app.external.reconcileLogins();
    const flagged = (await ok("GET", "/api/external")) as ExternalView;
    expect(flagged.logins.find((l) => l.id === held.login.id)).toMatchObject({
      held_elsewhere: true,
      needs_password: true,
    });
    // The other Rhizel's login was left as it was.
    const [kept] = await dynsec(inject("mqttUrl"), inject("mqttAdminPassword"), [
      { command: "getClient", username: user },
    ]);
    expect(kept!.data?.client).toMatchObject({ textname: loginTextname("another-instance") });

    // Without the yes: still refused, nothing changes on the broker.
    for (const body of [undefined, { take_over: false }]) {
      const res = await api("POST", `/api/external/logins/${held.login.id}/password`, body);
      expect(res.statusCode).toBe(409);
      expect(res.json()).toMatchObject({ error: { code: "held_elsewhere" } });
    }
    const old = await connectAs(user, held.password);
    expect(old.connected).toBe(true);
    old.end(true);

    // With it: a new password, this instance's name and role on it, the other's role taken off but not deleted.
    const { password } = (await ok("POST", `/api/external/logins/${held.login.id}/password`, {
      take_over: true,
    })) as { password: string };
    const dev = await connectAs(user, password);
    dev.publish(`${pre("held")}/x`, "mine", { qos: 0 });
    await hears(`${pre("held")}/x`, "mine");
    const [c, r] = await dynsec(inject("mqttUrl"), inject("mqttAdminPassword"), [
      { command: "getClient", username: user },
      { command: "getRole", rolename: otherRole },
    ]);
    const client = c!.data?.client as { textname: string; roles: { rolename: string }[] };
    expect(client.textname).toBe(loginTextname(instance));
    expect(client.roles.map((x) => x.rolename)).toEqual([`rhizel-ext-${held.login.id}`]);
    expect(r!.error).toBeUndefined();
    const after = (await ok("GET", "/api/external")) as ExternalView;
    expect(after.logins.find((l) => l.id === held.login.id)).toMatchObject({
      held_elsewhere: false,
      needs_password: false,
    });
    await t.app.external.reconcileLogins();
    const still = (await ok("GET", "/api/external")) as ExternalView;
    expect(still.logins.find((l) => l.id === held.login.id)!.held_elsewhere).toBe(false);
    const [act] = (await t.db.execute(
      sql`SELECT data FROM activity WHERE action = 'external_login.password' ORDER BY time DESC LIMIT 1`,
    )) as unknown as { data: Record<string, unknown> }[];
    expect(act!.data).toEqual({ took_over: true });
    await dynsec(inject("mqttUrl"), inject("mqttAdminPassword"), [{ command: "deleteRole", rolename: otherRole }]);
  });

  it("never takes over a broker login Rhizel didn't make", async () => {
    const mineToo = await login("Hand made", [pre("hand")]);
    await dynsec(inject("mqttUrl"), inject("mqttAdminPassword"), [
      { command: "modifyClient", username: mineToo.login.username, textname: "My own login" },
    ]);
    await t.app.external.reconcileLogins();
    const view = (await ok("GET", "/api/external")) as ExternalView;
    expect(view.logins.find((l) => l.id === mineToo.login.id)).toMatchObject({
      held_elsewhere: false,
      needs_password: true,
    });
    const res = await api("POST", `/api/external/logins/${mineToo.login.id}/password`, { take_over: true });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ error: { code: "conflict" } });
    const [c] = await dynsec(inject("mqttUrl"), inject("mqttAdminPassword"), [
      { command: "getClient", username: mineToo.login.username },
    ]);
    expect(c!.data?.client).toMatchObject({ textname: "My own login" });
  });

  it("reconcile puts a role's rules back when the broker's differ", async () => {
    const made = await login("Drift", [pre("drift")]);
    await dynsec(inject("mqttUrl"), inject("mqttAdminPassword"), [
      {
        command: "removeRoleACL",
        rolename: `rhizel-ext-${made.login.id}`,
        acltype: "publishClientSend",
        topic: `${pre("drift")}/#`,
      },
      {
        command: "addRoleACL",
        rolename: `rhizel-ext-${made.login.id}`,
        acltype: "publishClientSend",
        topic: "#",
        allow: true,
      },
    ]);
    await t.app.external.reconcileLogins();
    const [role] = await dynsec(inject("mqttUrl"), inject("mqttAdminPassword"), [
      { command: "getRole", rolename: `rhizel-ext-${made.login.id}` },
    ]);
    const acls = ((role!.data?.role as { acls?: { acltype: string; topic: string }[] } | undefined)?.acls ?? []).map(
      (a) => `${a.acltype} ${a.topic}`,
    );
    expect(acls.sort()).toEqual([`publishClientSend ${pre("drift")}/#`, `subscribePattern ${pre("drift")}/#`]);
  });

  it("keeps no password: not in the list, the activity or the database", async () => {
    const made = await login("Secret", [pre("secret")]);
    const fresh = (await ok("POST", `/api/external/logins/${made.login.id}/password`)) as { password: string };
    const list = JSON.stringify(await ok("GET", "/api/external"));
    const activity = JSON.stringify(await t.db.execute(sql`select * from activity`));
    const rows = JSON.stringify(await t.db.execute(sql`select * from ext_login`));
    for (const p of [made.password, fresh.password]) {
      expect(list).not.toContain(p);
      expect(activity).not.toContain(p);
      expect(rows).not.toContain(p);
    }
    const acts = await t.db.execute<{ action: string }>(
      sql`select action from activity where target_id = ${made.login.id} order by time`,
    );
    expect(acts.map((a) => a.action)).toEqual(["external_login.create", "external_login.password"]);
  });

  it("answers 503 without a broker", async () => {
    const saved = t.app.nodes;
    t.app.nodes = null;
    try {
      expect((await api("POST", "/api/external/logins", { name: "No", prefixes: [pre("no")] })).statusCode).toBe(503);
    } finally {
      t.app.nodes = saved;
    }
  });
});
