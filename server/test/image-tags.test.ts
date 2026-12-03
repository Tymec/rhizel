import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { MOSQUITTO_IMAGE, POSTGRES_IMAGE } from "./image.js";

// Dependabot bumps the tags in deploy/docker-compose.yml only; the test images and the dev database must follow.
const REPO = fileURLToPath(new URL("../../", import.meta.url));
const compose = parse(readFileSync(`${REPO}deploy/docker-compose.yml`, "utf8")) as {
  services: Record<string, { image?: string }>;
};
const rootPkg = JSON.parse(readFileSync(`${REPO}package.json`, "utf8")) as {
  scripts: Record<string, string>;
  packageManager: string;
};
const rootScripts = rootPkg.scripts;

describe("pinned image tags", () => {
  it("tests use the same database and broker images as the compose stack", () => {
    expect(compose.services.db?.image).toBe(POSTGRES_IMAGE);
    expect(compose.services.mosquitto?.image).toBe(MOSQUITTO_IMAGE);
  });

  it("the dev database and dev broker use the same images", () => {
    expect(rootScripts["dev:db"]?.split(/\s+/)).toContain(POSTGRES_IMAGE);
    expect(rootScripts["dev:mqtt"]?.split(/\s+/)).toContain(MOSQUITTO_IMAGE);
  });

  it("the Dockerfile reads pnpm's version from packageManager instead of pinning its own", () => {
    const dockerfile = readFileSync(`${REPO}Dockerfile`, "utf8");
    expect(rootPkg.packageManager).toMatch(/^pnpm@\d+\.\d+\.\d+/);
    expect(dockerfile).toContain("require('./package.json').packageManager");
    expect(dockerfile).not.toMatch(/pnpm@[\d$]/);
  });
});
