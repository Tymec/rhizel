import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { RESOURCES } from "../src/mcp/resources.js";
import { makeTestApp, type TestApp } from "./helpers.js";
import { makeKey, mcpClient } from "./mcpClient.js";

const REPO = fileURLToPath(new URL("../../", import.meta.url));
let t: TestApp;
let c: Client;
beforeAll(async () => {
  t = await makeTestApp();
  c = await mcpClient(t, (await makeKey(t)).token);
});
afterAll(async () => {
  await c?.close();
  await t?.close();
});

const textOf = (r: { contents: unknown[] }) => (r.contents[0] as { text: string }).text;

describe("MCP resources", () => {
  it("serves every grow guide, the safety spec, the build template and the glossary", async () => {
    const { resources } = await c.listResources();
    expect(resources.map((r) => r.uri).sort()).toEqual(RESOURCES.map((r) => r.uri).sort());
    expect(resources).toHaveLength(8);
    for (const r of resources) {
      const text = textOf(await c.readResource({ uri: r.uri }));
      expect(text.length, r.uri).toBeGreaterThan(200);
      expect(r.mimeType).toBe("text/markdown");
    }
  });

  it("the glossary is only section 0 of the system model", async () => {
    const text = textOf(await c.readResource({ uri: "rhizel://docs/glossary" }));
    expect(text.startsWith("## 0.")).toBe(true);
    expect(text).not.toMatch(/^## 1\./m);
  });

  it("every resource file exists and the Docker image copies it", () => {
    const dockerfile = readFileSync(`${REPO}Dockerfile`, "utf8");
    const copied = [...dockerfile.matchAll(/^COPY --from=build \/app\/docs\/(\S+) \/app\/docs\/\1$/gm)].map(
      (m) => m[1]!,
    );
    expect(dockerfile).toMatch(/DOCS_DIR=\/app\/docs/);
    // .dockerignore leaves docs out of the build context except these exact paths.
    const ignore = readFileSync(`${REPO}.dockerignore`, "utf8").split("\n");
    for (const p of copied) expect(ignore, `.dockerignore re-includes docs/${p}`).toContain(`!docs/${p}`);
    // Nothing else under docs/ (private notes, drafts) gets into the build context.
    expect(ignore).toContain("docs");
    const reincluded = ignore.filter((l) => l.startsWith("!docs/")).map((l) => l.slice("!docs/".length));
    expect(reincluded.sort()).toEqual([...copied].sort());
    for (const r of RESOURCES) {
      expect(existsSync(`${REPO}docs/${r.file}`), r.file).toBe(true);
      expect(
        copied.some((p) => r.file === p || r.file.startsWith(p.endsWith("/") ? p : `${p}/`)),
        `Dockerfile copies docs/${r.file}`,
      ).toBe(true);
    }
  });

  it("DOCS_DIR is configurable and defaults to the repo's docs", () => {
    const base = {
      DATABASE_URL: "postgres://u:p@localhost:5432/x",
      SESSION_SECRET: "x".repeat(32),
      APP_PASSWORD_HASH: "h",
      PUBLIC_BASE_URL: "https://example.test",
    };
    expect(loadConfig(base).docsDir).toBe(`${REPO}docs`);
    expect(loadConfig({ ...base, DOCS_DIR: "/app/docs" }).docsDir).toBe("/app/docs");
  });
});

describe("MCP prompts", () => {
  it("offers the three guided prompts", async () => {
    const { prompts } = await c.listPrompts();
    expect(prompts.map((p) => p.name).sort()).toEqual(["leak_test_result", "maintenance", "new_system"]);
    for (const name of ["new_system", "maintenance"]) {
      const p = await c.getPrompt({ name });
      expect((p.messages[0]!.content as { text: string }).text.length).toBeGreaterThan(100);
    }
    const leak = await c.getPrompt({
      name: "leak_test_result",
      arguments: { system_id: "11111111-1111-4111-8111-111111111111" },
    });
    const text = (leak.messages[0]!.content as { text: string }).text;
    expect(text).toContain("11111111-1111-4111-8111-111111111111");
    expect(text).toContain("record_leak_test");
  });
});
