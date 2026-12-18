import { fileURLToPath } from "node:url";
import { GenericContainer, type StartedTestContainer, Wait } from "testcontainers";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { ensureBrokerRoles, SERVER_USER } from "../src/ingest/broker.js";
import { connectMqtt } from "../src/ingest/mqtt.js";
import { connectPublisher, dynsec, EXT_TEST_PREFIX, ensureExtPublisher } from "./extHelpers.js";
import { MOSQUITTO_IMAGE } from "./image.js";

const url = () => inject("mqttUrl");
const password = () => inject("mqttAdminPassword");
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

beforeAll(async () => {
  await ensureExtPublisher(url(), password());
});

describe("the broker, for external devices", () => {
  it("gives the server's `#` subscription every device topic and never a $ topic", async () => {
    const ext = await connectMqtt(url(), { clientId: "ext-test-hash", username: SERVER_USER, password: password() });
    const sys = await connectMqtt(url(), { clientId: "ext-test-sys", username: SERVER_USER, password: password() });
    const pub = await connectPublisher(url());
    const onHash: string[] = [];
    const onSys: string[] = [];
    ext.on("message", (t) => onHash.push(t));
    sys.on("message", (t) => onSys.push(t));
    const [granted] = await ext.subscribeAsync("#", { qos: 0 });
    expect(granted?.qos).toBe(0);
    await sys.subscribeAsync("$SYS/#", { qos: 0 });
    await pub.publishAsync(`${EXT_TEST_PREFIX}hash/one`, "21.5", { qos: 1 });
    await wait(1500);
    expect(onHash).toContain(`${EXT_TEST_PREFIX}hash/one`);
    expect(onHash.filter((t) => t.startsWith("$"))).toEqual([]);
    // The broker does publish $SYS (its retained version topic at least): `#` just doesn't match it.
    expect(onSys.some((t) => t.startsWith("$SYS/"))).toBe(true);
    await Promise.all([ext.endAsync(), sys.endAsync(), pub.endAsync()]);
  });

  it("keeps two connections of the server's one login, with different client ids, both up", async () => {
    const a = await connectMqtt(url(), {
      clientId: "rhizel-server-exttest",
      username: SERVER_USER,
      password: password(),
      reconnect: true,
    });
    const b = await connectMqtt(url(), {
      clientId: "rhizel-server-exttest-ext",
      username: SERVER_USER,
      password: password(),
      reconnect: true,
    });
    let drops = 0;
    for (const c of [a, b]) c.on("close", () => drops++);
    const heard = { a: 0, b: 0 };
    a.on("message", () => heard.a++);
    b.on("message", () => heard.b++);
    await a.subscribeAsync(`${EXT_TEST_PREFIX}two`, { qos: 0 });
    await b.subscribeAsync(`${EXT_TEST_PREFIX}two`, { qos: 0 });
    const pub = await connectPublisher(url());
    await pub.publishAsync(`${EXT_TEST_PREFIX}two`, "1", { qos: 1 });
    await wait(1500);
    expect(drops).toBe(0);
    expect(a.connected && b.connected).toBe(true);
    expect(heard).toEqual({ a: 1, b: 1 });
    await Promise.all([a.endAsync(), b.endAsync(), pub.endAsync()]);
  });

  it("refuses a device login's publish outside its prefix", async () => {
    const pub = await connectPublisher(url());
    await expect(pub.publishAsync("rhizel/rz-unit-000001/status", "online", { qos: 1 })).rejects.toThrow(/authorized/);
    await pub.endAsync();
  });
});

describe("upgrading a broker set up by an older Rhizel", () => {
  const MOSQUITTO_DIR = fileURLToPath(new URL("../../deploy/mosquitto/", import.meta.url));
  const PASSWORD = "upgrade-test-admin-password";
  let broker: StartedTestContainer;
  let own: string;

  beforeAll(async () => {
    broker = await new GenericContainer(MOSQUITTO_IMAGE)
      .withCopyFilesToContainer([
        { source: `${MOSQUITTO_DIR}mosquitto.conf`, target: "/mosquitto/config/mosquitto.conf" },
        { source: `${MOSQUITTO_DIR}init.sh`, target: "/init.sh", mode: 0o755 },
      ])
      .withEnvironment({ MQTT_ADMIN_PASSWORD: PASSWORD })
      .withEntrypoint(["/init.sh"])
      .withExposedPorts(1883)
      .withWaitStrategy(Wait.forListeningPorts())
      .start();
    own = `mqtt://${broker.getHost()}:${broker.getMappedPort(1883)}`;
  });
  afterAll(async () => {
    await broker?.stop();
  });

  it("adds the `#` rule to the server's role on start, while the server is connected", async () => {
    await ensureBrokerRoles(own, PASSWORD);
    // What an older Rhizel left: its server role without `#`.
    const [removed] = await dynsec(own, PASSWORD, [
      { command: "removeRoleACL", rolename: "rhizel-server-role", acltype: "subscribePattern", topic: "#" },
    ]);
    expect(removed?.error).toBeUndefined();
    const running = await connectMqtt(own, {
      clientId: "rhizel-server-running",
      username: SERVER_USER,
      password: PASSWORD,
      reconnect: true,
    });
    await ensureBrokerRoles(own, PASSWORD);
    const [role] = await dynsec(own, PASSWORD, [{ command: "getRole", rolename: "rhizel-server-role" }]);
    const acls = (role?.data?.role as { acls?: { acltype: string; topic: string }[] } | undefined)?.acls ?? [];
    expect(acls).toContainEqual(expect.objectContaining({ acltype: "subscribePattern", topic: "#" }));
    // A second start changes nothing and doesn't fail.
    await ensureBrokerRoles(own, PASSWORD);
    await wait(2500);
    expect(running.connected).toBe(true);
    await running.endAsync();
  });
});
