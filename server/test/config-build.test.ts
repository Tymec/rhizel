import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";

const base = {
  DATABASE_URL: "postgres://x/y",
  SESSION_SECRET: "x".repeat(32),
  APP_PASSWORD_HASH: "$argon2id$x",
  PUBLIC_BASE_URL: "https://h.example.test",
};

describe("build info from the environment", () => {
  it("reads RHIZEL_DESCRIBE and RHIZEL_COMMIT", () => {
    const c = loadConfig({ ...base, RHIZEL_DESCRIBE: "v0.1.0-3-gabc1234", RHIZEL_COMMIT: "abc1234" });
    expect(c.build).toEqual({ version: "0.1.0", commit: "abc1234", commits_since: 3 });
  });
  it("the release check asks RELEASE_REPO, the project's repo by default", () => {
    expect(loadConfig({ ...base, RELEASE_REPO: "someone/fork" }).releaseRepo).toBe("someone/fork");
    expect(loadConfig(base).releaseRepo).toBe("Tymec/rhizel");
  });
  it("is dev without them", () => {
    expect(loadConfig(base).build.version).toBe("dev");
  });
});
