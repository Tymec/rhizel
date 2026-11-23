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
  test("TRUST_PROXY=true enables proxy trust", () => {
    expect(loadConfig({ ...valid, TRUST_PROXY: "true" }).trustProxy).toBe(true);
  });
  test("APPRISE_URL is optional and must be a URL", () => {
    expect(loadConfig(valid).appriseUrl).toBeUndefined();
    expect(loadConfig({ ...valid, APPRISE_URL: "http://apprise:8000" }).appriseUrl).toBe("http://apprise:8000");
    expect(() => loadConfig({ ...valid, APPRISE_URL: "apprise:8000" })).toThrow(/APPRISE_URL/);
  });
});
