import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { connectMqtt } from "../src/ingest/mqtt.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";
import { nodeId, potMeta, seedMeta } from "./nodeHelpers.js";

let t: TestApp;
const h = careApi(() => t);
beforeAll(async () => {
  t = await makeTestApp({ nodes: true });
});
afterAll(async () => t?.close());

/**
 * Runs `fn` while the server's client says it is disconnected, then puts the client back as it was. `fn` gets the
 * topics anything tried to publish meanwhile.
 */
async function whileBrokerDown(fn: (published: string[]) => Promise<void>) {
  const client = t.app.nodes!.client;
  const own = Object.getOwnPropertyDescriptor(client, "connected");
  // mqtt.js still writes the real state (a reconnect meanwhile): kept aside and put back afterwards.
  let real = client.connected;
  const publishAsync = client.publishAsync;
  const published: string[] = [];
  client.publishAsync = ((topic: string, ...rest: unknown[]) => {
    published.push(topic);
    return (publishAsync as (...a: unknown[]) => unknown).call(client, topic, ...rest);
  }) as typeof client.publishAsync;
  Object.defineProperty(client, "connected", {
    configurable: true,
    get: () => false,
    set: (v: boolean) => {
      real = v;
    },
  });
  try {
    await fn(published);
  } finally {
    client.publishAsync = publishAsync;
    if (own) Object.defineProperty(client, "connected", { ...own, value: real });
    else delete (client as unknown as Record<string, unknown>).connected;
  }
}

describe("a broker outage", () => {
  it("an error on a connected client is logged, never thrown (an unhandled 'error' would end the process)", async () => {
    const seen: string[] = [];
    const c = await connectMqtt(inject("mqttUrl"), {
      clientId: "outage-test",
      username: "rhizel-server",
      password: inject("mqttAdminPassword"),
      onError: (err) => seen.push(err.message),
    });
    expect(() => c.emit("error", Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" }))).not.toThrow();
    expect(seen).toEqual(["read ECONNRESET"]);
    await c.endAsync();
  });

  it("the server's own client survives a connection error", () => {
    expect(() => t.app.nodes!.client.emit("error", new Error("read ECONNRESET"))).not.toThrow();
  });

  it("changing a node while the broker is down answers 503 at once, and nothing is half-saved", async () => {
    const nid = nodeId("pot", 0xe10000);
    await h.ok("POST", "/api/nodes", { id: nid }, 201);
    await seedMeta(t, potMeta(nid));
    await whileBrokerDown(async (published) => {
      const res = await h.api("PATCH", `/api/nodes/${nid}`, { name: "Offline rename" });
      expect(res.statusCode).toBe(503);
      expect(res.json().error.message).toBe("The broker isn't reachable right now. Try again in a moment.");
      // At once: it never waited on a publish (that would hold the request for the publish timeout).
      expect(published).toEqual([]);
      expect((await h.ok("GET", `/api/nodes/${nid}`)).name).toBeNull();
    });
  });

  it("a timezone change while the broker is down is still saved", async () => {
    await whileBrokerDown(async () => {
      const res = await h.api("PATCH", "/api/settings", { timezone: "Europe/Warsaw" });
      expect(res.statusCode).toBe(200);
      expect(res.json().timezone).toBe("Europe/Warsaw");
    });
  });
});
