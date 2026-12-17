import { describe, expect, test } from "vitest";
import { loadConfig } from "../src/config.js";

const valid = {
  DATABASE_URL: "postgres://u:p@localhost:5432/hydro",
  SESSION_SECRET: "x".repeat(32),
  APP_PASSWORD_HASH: "$argon2id$v=19$m=19456,t=2,p=1$abc$def",
  PUBLIC_BASE_URL: "https://example.test",
};

describe("loadConfig", () => {
  test("lists every missing variable in one error", () => {
    expect(() => loadConfig({})).toThrow(/DATABASE_URL.*SESSION_SECRET.*APP_PASSWORD_HASH.*PUBLIC_BASE_URL/s);
  });
  test("rejects a short session secret", () => {
    expect(() => loadConfig({ ...valid, SESSION_SECRET: "short" })).toThrow(/SESSION_SECRET/);
  });
  test("port defaults to 8080", () => {
    expect(loadConfig(valid).port).toBe(8080);
  });
  test("RHIZEL_DEV_SIM_NODES is off by default, 1 or true turns it on, anything else is refused", () => {
    expect(loadConfig(valid).devSimNodes).toBe(false);
    expect(loadConfig({ ...valid, RHIZEL_DEV_SIM_NODES: "0" }).devSimNodes).toBe(false);
    expect(loadConfig({ ...valid, RHIZEL_DEV_SIM_NODES: "1" }).devSimNodes).toBe(true);
    expect(loadConfig({ ...valid, RHIZEL_DEV_SIM_NODES: "true" }).devSimNodes).toBe(true);
    expect(() => loadConfig({ ...valid, RHIZEL_DEV_SIM_NODES: "yes" })).toThrow(/RHIZEL_DEV_SIM_NODES/);
  });
  test("TRUST_PROXY=true enables proxy trust", () => {
    expect(loadConfig({ ...valid, TRUST_PROXY: "true" }).trustProxy).toBe(true);
  });
  test("APPRISE_URL is optional and must be a URL", () => {
    expect(loadConfig(valid).appriseUrl).toBeUndefined();
    expect(loadConfig({ ...valid, APPRISE_URL: "http://apprise:8000" }).appriseUrl).toBe("http://apprise:8000");
    expect(() => loadConfig({ ...valid, APPRISE_URL: "apprise:8000" })).toThrow(/APPRISE_URL/);
  });
});

describe("backup config", () => {
  test("the backup folder defaults to /data/backups", () => {
    expect(loadConfig(valid).backupDir).toBe("/data/backups");
    expect(loadConfig({ ...valid, BACKUP_DIR: "/mnt/b" }).backupDir).toBe("/mnt/b");
  });
  test("RESTORE_MAX_BYTES defaults to 10 GiB and must be a positive integer", () => {
    expect(loadConfig(valid).restoreMaxBytes).toBe(10 * 1024 ** 3);
    expect(loadConfig({ ...valid, RESTORE_MAX_BYTES: "1000" }).restoreMaxBytes).toBe(1000);
    expect(() => loadConfig({ ...valid, RESTORE_MAX_BYTES: "lots" })).toThrow(/RESTORE_MAX_BYTES/);
  });
  test("the broker is optional; MQTT_URL needs MQTT_ADMIN_PASSWORD", () => {
    expect(loadConfig(valid).mqtt).toBeUndefined();
    expect(() => loadConfig({ ...valid, MQTT_URL: "mqtt://mosquitto:1883" })).toThrow(/MQTT_ADMIN_PASSWORD/);
    expect(() => loadConfig({ ...valid, MQTT_URL: "http://x", MQTT_ADMIN_PASSWORD: "pw" })).toThrow(/MQTT_URL/);
    expect(loadConfig({ ...valid, MQTT_URL: "mqtt://mosquitto:1883", MQTT_ADMIN_PASSWORD: "pw" }).mqtt).toEqual({
      url: "mqtt://mosquitto:1883",
      adminPassword: "pw",
      nodeHost: null,
      nodePort: 1883,
    });
  });
  test("NODE_MQTT_HOST and NODE_MQTT_PORT say where nodes reach the broker", () => {
    const c = loadConfig({
      ...valid,
      MQTT_URL: "mqtt://mosquitto:1883",
      MQTT_ADMIN_PASSWORD: "pw",
      NODE_MQTT_HOST: "192.0.2.10",
      NODE_MQTT_PORT: "8883",
    });
    expect(c.mqtt).toMatchObject({ nodeHost: "192.0.2.10", nodePort: 8883 });
    expect(() =>
      loadConfig({ ...valid, MQTT_URL: "mqtt://m:1883", MQTT_ADMIN_PASSWORD: "pw", NODE_MQTT_HOST: "a:b" }),
    ).toThrow(/NODE_MQTT_HOST/);
    expect(() =>
      loadConfig({ ...valid, MQTT_URL: "mqtt://m:1883", MQTT_ADMIN_PASSWORD: "pw", NODE_MQTT_PORT: "0" }),
    ).toThrow(/NODE_MQTT_PORT/);
  });
});
