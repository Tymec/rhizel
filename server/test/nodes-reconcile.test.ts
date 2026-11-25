import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { node } from "../src/db/schema.js";
import { connectMqtt } from "../src/ingest/mqtt.js";
import { makeNodePassword } from "../src/ingest/password.js";
import { reconcile } from "../src/nodes/reconcile.js";
import { instanceId } from "../src/settings/service.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";
import { nodeId } from "./nodeHelpers.js";

let t: TestApp;
const h = careApi(() => t);
beforeAll(async () => {
  t = await makeTestApp({ nodes: true });
});
afterAll(async () => t?.close());

const id = () => nodeId("unit", 0xd00000);
const rt = () => t.app.nodes!;

describe("reconcile", () => {
  it("flags a real node the broker has no login for, without deleting anything", async () => {
    const nid = id();
    await h.ok("POST", "/api/nodes", { id: nid }, 201);
    await rt().broker.deleteNode(nid); // as after a restore onto a new broker
    const r = await reconcile(t.db, rt());
    expect(r.missing).toContain(nid);
    const list = await h.ok("GET", "/api/nodes");
    expect(list.find((n: { id: string }) => n.id === nid)).toMatchObject({ login_missing: true });
    // A new password makes the login again and clears the flag.
    const { password } = await h.ok("POST", `/api/nodes/${nid}/password`);
    const c = await connectMqtt(inject("mqttUrl"), { clientId: nid, username: nid, password });
    await c.endAsync();
    expect((await h.ok("GET", `/api/nodes/${nid}`)).login_missing).toBe(false);
  });

  it("makes a simulated node's login again with its stored password", async () => {
    const nid = id();
    const password = makeNodePassword();
    await t.db.insert(node).values({ id: nid, role: "unit", simulated: true, sim: { kind: "unit", password } });
    const r = await reconcile(t.db, rt());
    expect(r.recreated).toContain(nid);
    const c = await connectMqtt(inject("mqttUrl"), { clientId: nid, username: nid, password });
    await c.endAsync();
  });

  it("deletes the login of a simulated node that no longer exists, leaves other unknown logins alone", async () => {
    const gone = id();
    const outside = id();
    await rt().broker.createNode(gone, makeNodePassword(), { simulatedBy: await instanceId(t.db) });
    // Another Rhizel's simulated node on the same broker is none of this one's business.
    const theirs = id();
    await rt().broker.createNode(theirs, makeNodePassword(), { simulatedBy: "another-instance" });
    await rt().broker.createNode(outside, makeNodePassword());
    const r = await reconcile(t.db, rt());
    expect(r.deleted).toContain(gone);
    expect(r.deleted).not.toContain(outside);
    const clients = await rt().broker.listClients();
    expect(clients).not.toContain(gone);
    expect(clients).toContain(outside);
    expect(clients).toContain(theirs);
  });

  it("ignores removed nodes", async () => {
    const nid = id();
    await t.db.insert(node).values({ id: nid, role: "unit", status: "removed" });
    expect((await reconcile(t.db, rt())).missing).not.toContain(nid);
    await t.db.delete(node).where(eq(node.id, nid));
  });
});
