import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { makeApi, type SimApi } from "../src/scripts/sim/api.js";
import { runCommand } from "../src/scripts/sim/cli.js";
import { parseDuration, parseScenario, runScenario } from "../src/scripts/sim/scenario.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";

const SCENARIOS = fileURLToPath(new URL("../src/scripts/sim/scenarios/", import.meta.url));

describe("durations", () => {
  it("read s, m, h and d", () => {
    expect([parseDuration("30s"), parseDuration("10m"), parseDuration("2h"), parseDuration("1d")]).toEqual([
      30, 600, 7200, 86_400,
    ]);
    expect(() => parseDuration("10 minutes")).toThrow(/30s, 10m, 2h/);
  });
});

describe("scenario files", () => {
  it("the shipped ones parse, in order, with their times in seconds", () => {
    for (const f of [
      "heatwave",
      "ph-crash",
      "sensor-dropout",
      "node-offline",
      "broken-payload",
      "ph-drift",
      "level-trip",
    ])
      expect(() => parseScenario(readFileSync(`${SCENARIOS}${f}.yaml`, "utf8"), ["rz-unit-000000"])).not.toThrow();
    const steps = parseScenario(readFileSync(`${SCENARIOS}heatwave.yaml`, "utf8"), ["rz-unit-0a0b0c"]);
    expect(steps.map((s) => s.at)).toEqual([0, 600, 1200, 3000]);
    expect(steps[0]).toEqual({
      at: 0,
      node: "rz-unit-0a0b0c",
      action: "set",
      body: { entity: "water_temp", value: 24, for_s: 600 },
    });
  });

  it("a bad step says which line", () => {
    const text = "- { at: '+0s', do: set, entity: ph, value: 5 }\n- { at: '+1m', do: explode }\n";
    expect(() => parseScenario(text, ["rz-unit-000000"])).toThrow(/line 2.*explode/);
    expect(() => parseScenario("- { at: soon, do: reset }\n", ["rz-unit-000000"])).toThrow(/line 1/);
    expect(() => parseScenario("- { at: '+0s', do: reset }\n", [])).toThrow(/node/);
  });

  it("runs its steps in order at their times, then reports what it touched", async () => {
    const calls: string[] = [];
    const waits: number[] = [];
    const api = { call: async (n: string, a: string, b: object) => calls.push(`${n} ${a} ${JSON.stringify(b)}`) };
    const touched = await runScenario(
      parseScenario("- { at: '+0s', do: offline }\n- { at: '+2m', do: online }\n", ["rz-unit-0a0b0c"]),
      api as unknown as SimApi,
      async (ms) => void waits.push(ms),
    );
    expect(calls).toEqual(["rz-unit-0a0b0c offline {}", "rz-unit-0a0b0c online {}"]);
    expect(waits.reduce((a, b) => a + b, 0)).toBeGreaterThanOrEqual(119_000);
    expect([...touched]).toEqual(["rz-unit-0a0b0c"]);
  });
});

describe("the command against a running Rhizel", () => {
  let t: TestApp;
  let api: SimApi;
  beforeAll(async () => {
    t = await makeTestApp({ nodes: true });
    const h = careApi(() => t);
    await h.ok("PATCH", "/api/settings", { developer_mode: true });
    const { token } = await h.ok("POST", "/api/keys", { name: "laptop", scopes: ["dev"] }, 201);
    // fetch, answered by the app itself.
    const fetchImpl = (async (url: string, init: RequestInit = {}) => {
      const res = await t.app.inject({
        method: (init.method ?? "GET") as "GET",
        url: new URL(url).pathname,
        headers: init.headers as Record<string, string>,
        ...(init.body ? { payload: String(init.body) } : {}),
      });
      return new Response(res.statusCode === 204 ? null : res.body, { status: res.statusCode });
    }) as typeof fetch;
    api = makeApi("http://rhizel.test", token, fetchImpl);
  });
  afterAll(async () => t?.close());

  it("add, set with --for, list and remove", async () => {
    const out: string[] = [];
    const say = (s: string) => out.push(s);
    await runCommand(["add", "unit"], api, say);
    const id = /rz-unit-[0-9a-f]{6}/.exec(out.join("\n"))![0];
    await runCommand(["set", id, "water_temp", "50", "--for", "10m"], api, say);
    await runCommand(["list"], api, say);
    expect(out.join("\n")).toContain("water_temp = 50");
    await runCommand(["remove", id], api, say);
    await runCommand(["list"], api, say);
    expect(out.at(-1)).toBe("No simulated nodes. Add one: pnpm sim add unit");
  });

  it("add pot takes a pot type, and its node reads like that pot", async () => {
    const out: string[] = [];
    const say = (s: string) => out.push(s);
    await runCommand(["add", "pot", "kratky"], api, say);
    const id = /rz-pot-[0-9a-f]{6}/.exec(out.join("\n"))![0];
    const sim = (await api.list()).find((s) => s.id === id)!;
    expect(sim.pot_type).toBe("kratky");
    expect(sim.entities).toContain("level_pot");
    await expect(runCommand(["add", "pot", "bonsai"], api, say)).rejects.toThrow("usage: pnpm sim add");
    await expect(runCommand(["add", "unit", "kratky"], api, say)).rejects.toThrow("usage: pnpm sim add");
    await runCommand(["press", id], api, say);
    await runCommand(["remove", id], api, say);
  });

  it("explains a mistake instead of throwing a stack", async () => {
    const out: string[] = [];
    await expect(runCommand(["set", "rz-unit-ffffff", "ph"], api, (s) => out.push(s))).rejects.toThrow(
      /usage: pnpm sim set <node> <entity> <value>/,
    );
    await expect(runCommand(["reset", "rz-unit-ffffff"], api, (s) => out.push(s))).rejects.toThrow(
      /No such simulated node/,
    );
  });
});
