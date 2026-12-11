import type { MqttClient } from "mqtt";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { type BrokerAdmin, createBrokerAdmin, ensureBrokerRoles } from "../src/ingest/broker.js";
import { connectMqtt } from "../src/ingest/mqtt.js";
import { makeNodePassword, NODE_PASSWORD_RE } from "../src/ingest/password.js";

const url = () => inject("mqttUrl");
const SERVER = { username: "rhizel-server", password: inject("mqttAdminPassword") };
const id = (n: number) => `rz-unit-${(0xb00000 + n).toString(16)}`;

let server: MqttClient;
let admin: BrokerAdmin;
beforeAll(async () => {
  await ensureBrokerRoles(url(), SERVER.password);
  server = await connectMqtt(url(), { clientId: "broker-test-server", ...SERVER });
  admin = await createBrokerAdmin(server);
});
afterAll(async () => {
  await server?.endAsync();
});

/** Messages the server login sees on `filter` during `ms`. */
async function heard(filter: string, ms: number, act: () => Promise<void>): Promise<string[]> {
  const seen: string[] = [];
  const on = (t: string, p: Buffer) => t.startsWith("rhizel/") && seen.push(`${t} ${p.toString()}`);
  server.on("message", on);
  await server.subscribeAsync(filter, { qos: 1 });
  await act();
  await new Promise((r) => setTimeout(r, ms));
  server.off("message", on);
  await server.unsubscribeAsync(filter);
  return seen;
}

describe("node passwords", () => {
  it("are XXXX-XXXX from letters and digits that can't be mixed up", () => {
    for (let i = 0; i < 1000; i++) expect(makeNodePassword()).toMatch(/^[2-9A-HJKMNP-Z]{4}-[2-9A-HJKMNP-Z]{4}$/);
    expect(NODE_PASSWORD_RE.test("K7QM-4XHT")).toBe(true);
    expect(new Set(Array.from({ length: 200 }, makeNodePassword)).size).toBe(200);
  });
});

describe("broker logins", () => {
  it("lets a node write only its own topics", async () => {
    const pw = makeNodePassword();
    await admin.createNode(id(1), pw);
    const node = await connectMqtt(url(), { clientId: id(1), username: id(1), password: pw });
    const seen = await heard(`rhizel/+/meta`, 400, async () => {
      await node.publishAsync(`rhizel/${id(1)}/meta`, "mine", { qos: 1 });
      await expect(node.publishAsync(`rhizel/${id(99)}/meta`, "not mine", { qos: 1 })).rejects.toThrow(/authorized/);
      await expect(node.publishAsync(`rhizel/${id(1)}/config/desired`, "forged", { qos: 1 })).rejects.toThrow(
        /authorized/,
      );
    });
    // Other test files share the broker: only this test's two node ids matter.
    expect(seen.filter((m) => m.includes(id(1)) || m.includes(id(99)))).toEqual([`rhizel/${id(1)}/meta mine`]);
    await node.endAsync();
  });

  it("lets a node read everyone's state and its own commands, not others' commands", async () => {
    const pw = makeNodePassword();
    await admin.createNode(id(2), pw);
    const node = await connectMqtt(url(), { clientId: id(2), username: id(2), password: pw });
    const got: string[] = [];
    node.on("message", (t) => got.push(t));
    await node.subscribeAsync([`rhizel/${id(3)}/e/ph/state`, `rhizel/${id(2)}/cmd`, `rhizel/${id(2)}/config/desired`], {
      qos: 1,
    });
    await expect(node.subscribeAsync(`rhizel/${id(3)}/cmd`, { qos: 1 })).rejects.toThrow(/authorized/);
    await expect(node.subscribeAsync("rhizel/#", { qos: 1 })).rejects.toThrow(/authorized/);
    const pw3 = makeNodePassword();
    await admin.createNode(id(3), pw3);
    const other = await connectMqtt(url(), { clientId: id(3), username: id(3), password: pw3 });
    await other.publishAsync(`rhizel/${id(3)}/e/ph/state`, "{}", { qos: 1 });
    await other.endAsync();
    await server.publishAsync(`rhizel/${id(2)}/cmd`, "{}", { qos: 1 });
    await server.publishAsync(`rhizel/${id(2)}/config/desired`, "{}", { qos: 1 });
    await new Promise((r) => setTimeout(r, 300));
    expect(got.sort()).toEqual([`rhizel/${id(2)}/cmd`, `rhizel/${id(2)}/config/desired`, `rhizel/${id(3)}/e/ph/state`]);
    await node.endAsync();
  });

  it("refuses a wrong password, a new password replaces the old one, a deleted node can't log in", async () => {
    const pw = makeNodePassword();
    await admin.createNode(id(4), pw);
    await expect(connectMqtt(url(), { clientId: id(4), username: id(4), password: "WRONG-PASS" })).rejects.toThrow();
    const next = makeNodePassword();
    await admin.setPassword(id(4), next);
    await expect(connectMqtt(url(), { clientId: id(4), username: id(4), password: pw })).rejects.toThrow();
    const ok = await connectMqtt(url(), { clientId: id(4), username: id(4), password: next });
    await ok.endAsync();
    await admin.deleteNode(id(4));
    await expect(connectMqtt(url(), { clientId: id(4), username: id(4), password: next })).rejects.toThrow();
  });

  it("lists its clients, the server's own included", async () => {
    const pw = makeNodePassword();
    await admin.createNode(id(5), pw);
    const list = await admin.listClients();
    expect(list).toContain(id(5));
    expect(list).toContain("rhizel-server");
  });

  it("making the roles again on the next start changes nothing and keeps the server connected", async () => {
    await ensureBrokerRoles(url(), SERVER.password);
    expect(server.connected).toBe(true);
    const pw = makeNodePassword();
    await admin.createNode(id(6), pw);
    const node = await connectMqtt(url(), { clientId: id(6), username: id(6), password: pw });
    await node.endAsync();
  });

  it("a second createNode for the same id is refused", async () => {
    const pw = makeNodePassword();
    await admin.createNode(id(7), pw);
    await expect(admin.createNode(id(7), pw)).rejects.toThrow(/exists/i);
  });

  it("refuses a message bigger than 64 KiB (the server's limit is 16 KiB anyway)", async () => {
    const pw = makeNodePassword();
    await admin.createNode(id(8), pw);
    const node = await connectMqtt(url(), { clientId: id(8), username: id(8), password: pw, onError: () => {} });
    const topic = `rhizel/${id(8)}/meta`;
    // mqtt 5.17 reads the broker's Maximum Packet Size from the CONNACK and refuses an oversized publish itself,
    // so nothing is sent. A faulty node client would send it, so also write the bytes by hand: the broker must
    // still drop the connection.
    const refused = await new Promise<Error | undefined>((r) =>
      node.publish(topic, "x".repeat(70_000), { qos: 0 }, (err) => r(err)),
    );
    expect(refused?.message).toMatch(/Maximum Packet Size/);
    expect(node.connected).toBe(true);

    const closed = new Promise<void>((r) => node.once("close", () => r()));
    const body = Buffer.concat([
      Buffer.from([topic.length >> 8, topic.length & 0xff]),
      Buffer.from(topic),
      Buffer.from([0]), // no properties
      Buffer.alloc(70_000, "x"),
    ]);
    const length: number[] = [];
    for (let n = body.length; ; ) {
      const b = n & 0x7f;
      n >>= 7;
      length.push(n ? b | 0x80 : b);
      if (!n) break;
    }
    node.stream.write(Buffer.concat([Buffer.from([0x30, ...length]), body])); // PUBLISH, QoS 0
    await closed;
    node.end(true);
  });
});
