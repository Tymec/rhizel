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
    const rt = t.app.nodes!;
    const realConnected = Object.getOwnPropertyDescriptor(rt.client, "connected");
    Object.defineProperty(rt.client, "connected", { value: false, configurable: true });
    try {
      const started = Date.now();
      const res = await h.api("PATCH", `/api/nodes/${nid}`, { name: "Offline rename" });
      expect(res.statusCode).toBe(503);
      expect(res.json().error.message).toBe("The broker isn't reachable right now. Try again in a moment.");
      expect(Date.now() - started).toBeLessThan(2000);
      expect((await h.ok("GET", `/api/nodes/${nid}`)).name).toBeNull();
    } finally {
      if (realConnected) Object.defineProperty(rt.client, "connected", realConnected);
      else delete (rt.client as unknown as Record<string, unknown>).connected;
    }
  });

  it("a timezone change while the broker is down is still saved", async () => {
    const rt = t.app.nodes!;
    Object.defineProperty(rt.client, "connected", { value: false, configurable: true });
    try {
      const res = await h.api("PATCH", "/api/settings", { timezone: "Europe/Warsaw" });
      expect(res.statusCode).toBe(200);
      expect(res.json().timezone).toBe("Europe/Warsaw");
    } finally {
      delete (rt.client as unknown as Record<string, unknown>).connected;
    }
  });
});
