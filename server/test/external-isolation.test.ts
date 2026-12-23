import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { and, eq, isNull, ne, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { alert, node } from "../src/db/schema.js";
import { EventBus } from "../src/events/bus.js";
import { ExtLimits } from "../src/external/limits.js";
import { RulesEngine } from "../src/rules/engine.js";
import { careApi } from "./careHelpers.js";
import { addDevice, addMapping } from "./extHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";
import { nodeId, seedMeta, unitMeta } from "./nodeHelpers.js";

/**
 * 06 WS-DET-10: external device values never reach the safety rules, the nodes, the node ingest or the rules
 * engine. Checked twice: nothing those import (all the way down) is external code or touches external tables, and
 * feeding external values changes nothing they show.
 */
const SRC = fileURLToPath(new URL("../src/", import.meta.url));
const GUARDED = ["safety/", "nodes/", "ingest/", "rules/engine.ts", "rules/health.ts"];
const EXT_NAMES = /\b(extSample\w*|extMapping|extDevice|extLogin|ext_sample\w*|ext_mapping|ext_device|ext_login)\b/;
/** The schema declares every table; what matters is who uses the external ones. */
const TEXT_EXEMPT = new Set(["db/schema.ts"]);

const tsFiles = (dir: string): string[] =>
  readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? tsFiles(p) : p.endsWith(".ts") ? [p] : [];
  });
const IMPORT = /(?:import|export)\s[^;]*?from\s*["'](\.[^"']+)["']|import\s*\(?\s*["'](\.[^"']+)["']/g;
const importsOf = (file: string): string[] =>
  [...readFileSync(file, "utf8").matchAll(IMPORT)].map((m) =>
    resolve(dirname(file), (m[1] ?? m[2])!.replace(/\.js$/, ".ts")),
  );

/** Every file reachable from the guarded ones, with the file that first imported it. */
function reachable(): Map<string, string | null> {
  const starts = GUARDED.flatMap((g) => (g.endsWith("/") ? tsFiles(join(SRC, g)) : [join(SRC, g)]));
  const seen = new Map<string, string | null>();
  const queue: [string, string | null][] = starts.map((s) => [s, null]);
  while (queue.length) {
    const [f, from] = queue.shift()!;
    if (seen.has(f)) continue;
    seen.set(f, from);
    for (const next of importsOf(f)) queue.push([next, f]);
  }
  return seen;
}
const chain = (seen: Map<string, string | null>, file: string) => {
  const out: string[] = [];
  for (let f: string | null | undefined = file; f; f = seen.get(f)) out.push(relative(SRC, f));
  return out.join(" <- ");
};

describe("external values stay away from safety (import graph)", () => {
  const seen = reachable();

  it("walks the real graph", () => {
    expect(seen.get(join(SRC, "safety/rules.ts"))).toBeDefined();
    expect(chain(seen, join(SRC, "rules/alerts.ts"))).toMatch(/rules\/alerts\.ts <- /);
    expect(seen.size).toBeGreaterThan(40);
  });

  it("reaches no external code and no external table", () => {
    const bad: string[] = [];
    for (const f of seen.keys()) {
      const rel = relative(SRC, f);
      if (rel.startsWith("external/")) bad.push(`imports external code: ${chain(seen, f)}`);
      else if (!TEXT_EXEMPT.has(rel) && EXT_NAMES.test(readFileSync(f, "utf8")))
        bad.push(`uses an external table: ${chain(seen, f)}`);
    }
    expect(bad).toEqual([]);
  });

  it("reaches no camera code, and only equipment's own rules touch the camera tables", () => {
    const bad = [...seen.keys()].filter((f) => relative(SRC, f).startsWith("cameras/"));
    expect(bad.map((f) => chain(seen, f))).toEqual([]);
    // gear/equipment.ts asks whether a camera has a connection, so it can't become another kind.
    const users = [...seen.keys()]
      .map((f) => relative(SRC, f))
      .filter((f) => {
        const names = /import\s*\{([^}]*)\}\s*from\s*"[./]*db\/schema\.js"/.exec(readFileSync(join(SRC, f), "utf8"));
        return names?.[1]?.split(",").some((n) => ["camera", "cameraStill"].includes(n.trim()));
      });
    expect(users).toEqual(["gear/equipment.ts"]);
  });

  /**
   * Care is a legitimate reader of one external value: a soil pot's device soil moisture decides its watering (MQ).
   * It gets it only through env/soilHooks.ts, a registry the external code fills in at start (the graph above walks
   * through it and finds nothing external). Only care and the plant's dry level ask it; its answers go into care
   * tasks and the care view, never into a safety, node or engine decision.
   */
  it("care reads device soil moisture only through its hook", () => {
    const hook = join(SRC, "env/soilHooks.ts");
    expect(importsOf(hook)).toEqual([join(SRC, "db/client.ts")]);
    const askers = tsFiles(SRC)
      .filter((f) => importsOf(f).includes(hook))
      .map((f) => relative(SRC, f))
      .sort();
    expect(askers).toEqual([
      "care/rules.ts",
      "care/tasks.ts",
      "external/register.ts",
      "external/soil.ts",
      "plants/dryLevel.ts",
    ]);
  });

  /**
   * The graph walk can't see values a hook hands over at run time, and the hooks are reachable from everything (any
   * write records activity, which reaches care and gear). So the hooks' readers are pinned too: each one only shows
   * device values (an equipment's plug and probe, a heater's probe, a place's value count) or names an `external`
   * alert, and none of them is safety, node, node-ingest or rules-engine code. A new reader is a reviewed change here.
   */
  it("the other hooks have only these readers, none of them guarded", () => {
    const readersOf = (file: string) =>
      tsFiles(SRC)
        .filter((f) => importsOf(f).includes(join(SRC, file)))
        .map((f) => relative(SRC, f))
        .sort();
    expect(readersOf("env/targetHooks.ts")).toEqual(["env/readings.ts", "external/register.ts"]);
    expect(readersOf("gear/plugHooks.ts")).toEqual(["external/register.ts", "gear/equipment.ts", "gear/reach.ts"]);
    const registersScope = tsFiles(SRC)
      .filter((f) => /\bregisterScopeInfo\s*\(/.test(readFileSync(f, "utf8")))
      .map((f) => relative(SRC, f))
      .sort();
    expect(registersScope).toEqual(["external/register.ts", "rules/alerts.ts"]);

    const hooks = ["env/soilHooks.ts", "env/targetHooks.ts", "gear/plugHooks.ts"].map((h) => join(SRC, h));
    const guarded = GUARDED.flatMap((g) => (g.endsWith("/") ? tsFiles(join(SRC, g)) : [join(SRC, g)]));
    const direct = guarded.filter((f) => importsOf(f).some((i) => hooks.includes(i))).map((f) => relative(SRC, f));
    expect(direct).toEqual([]);
  });
});

describe("external values stay away from safety (behaviour)", () => {
  let t: TestApp;
  const h = careApi(() => t);
  let bus: EventBus;
  let engine: RulesEngine;
  let limits: ExtLimits;
  let clock = new Date();
  const T0 = Date.now() - 6 * 3600_000;
  const at = (min: number) => new Date(T0 + min * 60_000);

  beforeAll(async () => {
    t = await makeTestApp({ nodes: true, species: true });
    bus = new EventBus();
    engine = new RulesEngine({
      db: t.db,
      config: t.app.config,
      bus,
      log: { warn() {}, debug() {} },
      notify: async () => {},
      now: () => clock,
    });
    engine.start();
    limits = new ExtLimits({ db: t.db, bus, log: { warn() {} }, notify: async () => {} });
    limits.listen();
  });
  afterAll(async () => {
    engine?.stop();
    limits?.stop();
    await t?.close();
  });

  it("feeding external values on a node's system changes nothing safety, nodes or the rules engine show", async () => {
    const nid = nodeId("unit", 0xe70000);
    await seedMeta(t, unitMeta(nid));
    const sys = (await h.tote(await h.room(), { name: "Guarded tote" })) as { id: string; sites: { id: string }[] };
    await h.ok("POST", `/api/nodes/${nid}/attach`, { system_id: sys.id });
    await t.db.update(node).set({ conn: "online" }).where(eq(node.id, nid));
    await h.plant({ type: "site", id: sys.sites[0]!.id });
    await h.ok("PUT", `/api/systems/${sys.id}/targets`, { ph: { min: 5.8, max: 6.3, crit_max: 6.8 } });
    // A node alert of its own, so there's something for external values to disturb.
    for (const min of [0, 11]) {
      clock = at(min);
      const row = { time: at(min), nodeId: nid, entityId: "ph", value: 7, quality: "ok", data: null };
      await t.db.execute(sql`INSERT INTO sample (time, node_id, entity_id, value, quality)
        VALUES (${row.time.toISOString()}::timestamptz, ${nid}, 'ph', 7, 'ok') ON CONFLICT DO NOTHING`);
      bus.emit({ type: "sample", row });
      await engine.idle();
    }
    clock = at(32);
    await engine.sweep(clock);
    await engine.idle();

    const snapshot = async () => ({
      safety: await h.ok("GET", "/api/safety"),
      node: await h.ok("GET", `/api/nodes/${nid}`),
      targets: await h.ok("GET", `/api/systems/${sys.id}/targets`),
      alerts: await t.db.select().from(alert).where(ne(alert.scopeType, "external")).orderBy(alert.openedAt),
      samples: await t.db.execute(sql`select count(*)::int as n from sample`),
    });
    const before = await snapshot();
    expect(before.alerts.filter((a) => a.closedAt === null).map((a) => a.metric)).toContain("ph");

    // External humidity and air temperature on the same system, far out of the node's targets and their own limits.
    const dev = await addDevice(t.db, { topic: "guard/sensor" });
    const ids: string[] = [];
    for (const metric of ["rh", "air_c"])
      ids.push(
        await addMapping(t.db, {
          deviceId: dev,
          metric,
          path: metric,
          target: { type: "system", id: sys.id },
          alertMin: 0,
          alertMax: 1,
        }),
      );
    for (const min of [32, 63]) {
      clock = at(min);
      for (const [i, metric] of ["rh", "air_c"].entries()) {
        await t.db.execute(sql`insert into ext_sample (time, mapping_id, target_type, target_id, metric, value)
          values (${at(min).toISOString()}, ${ids[i]!}, 'system', ${sys.id}, ${metric}, 40)`);
        bus.emit({
          type: "ext_value",
          mappingId: ids[i]!,
          deviceId: dev,
          target: { type: "system", id: sys.id },
          metric,
          value: 40,
          at: at(min),
        });
      }
      await engine.idle();
      await limits.settled();
    }
    // The engine's own sweep (which closes alerts of things gone) leaves external warnings alone.
    clock = at(32);
    await engine.sweep(clock);
    await engine.idle();

    const ext = await t.db
      .select()
      .from(alert)
      .where(and(eq(alert.scopeType, "external"), isNull(alert.closedAt)));
    expect(ext.map((a) => a.metric).sort()).toEqual(["air_c", "rh"]);
    expect(ext.every((a) => a.severity === "warning")).toBe(true);
    const after = await snapshot();
    expect(after).toEqual(before);
  });
});
