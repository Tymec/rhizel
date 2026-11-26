import { fileURLToPath } from "node:url";
import { PostgreSqlContainer } from "@testcontainers/postgresql";
import { GenericContainer, Wait } from "testcontainers";
import type { TestProject } from "vitest/node";
import { ensureBrokerRoles } from "../src/ingest/broker.js";
import { MOSQUITTO_IMAGE, POSTGRES_IMAGE } from "./image.js";

declare module "vitest" {
  export interface ProvidedContext {
    pgUrl: string;
    mqttUrl: string;
    mqttAdminPassword: string;
  }
}

export const TEST_MQTT_ADMIN_PASSWORD = "test-broker-admin-password";
const MOSQUITTO_DIR = fileURLToPath(new URL("../../deploy/mosquitto/", import.meta.url));

/** One Postgres and one Mosquitto (deploy/mosquitto, as in production) for the whole run. */
export default async function setup(project: TestProject) {
  const [pg, mq] = await Promise.all([
    new PostgreSqlContainer(POSTGRES_IMAGE).start(),
    new GenericContainer(MOSQUITTO_IMAGE)
      .withCopyFilesToContainer([
        { source: `${MOSQUITTO_DIR}mosquitto.conf`, target: "/mosquitto/config/mosquitto.conf" },
        { source: `${MOSQUITTO_DIR}init.sh`, target: "/init.sh", mode: 0o755 },
      ])
      .withEnvironment({ MQTT_ADMIN_PASSWORD: TEST_MQTT_ADMIN_PASSWORD })
      .withEntrypoint(["/init.sh"])
      .withExposedPorts(1883)
      .withWaitStrategy(Wait.forListeningPorts())
      .start(),
  ]);
  const mqttUrl = `mqtt://${mq.getHost()}:${mq.getMappedPort(1883)}`;
  // Once, before any test file connects: giving the server login its role disconnects every server login.
  await ensureBrokerRoles(mqttUrl, TEST_MQTT_ADMIN_PASSWORD);
  project.provide("pgUrl", pg.getConnectionUri());
  project.provide("mqttUrl", mqttUrl);
  project.provide("mqttAdminPassword", TEST_MQTT_ADMIN_PASSWORD);
  return async () => {
    await Promise.all([pg.stop(), mq.stop()]);
  };
}
