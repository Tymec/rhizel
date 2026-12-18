import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PotType, TemplateView } from "@rhizel/shared";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { USER, withActor } from "../src/activity/context.js";
import { writeBackup } from "../src/backup/archive.js";
import { restoreBackup } from "../src/backup/restore.js";
import { node, plant } from "../src/db/schema.js";
import { sink, writeTarGz } from "./backupHelpers.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";
import { nodeId, potFloatMeta, potMeta, seedMeta } from "./nodeHelpers.js";

// MG design, Backup: templates are grower data and go in before the nodes that point at them.

let src: TestApp;
let dst: TestApp;
let old: TestApp;
const a = careApi(() => src);
const REAL_SOIL = nodeId("pot", 0xf60000);
const REAL_KRATKY = nodeId("pot", 0xf60000);
const SIM = nodeId("pot", 0xf60000);
const DELETED_TPL = nodeId("pot", 0xf60000);
let tpl: TemplateView;
let plantId: string;
const dryAfter = new Date("2026-12-10T08:00:00Z");

async function adopt(id: string, potType: PotType, body: object) {
  await seedMeta(src, potType === "soil_pot" ? potMeta(id) : potFloatMeta(id));
  const sys = await a.pot(await a.room(), { type: potType, name: `Pot ${id.slice(-4)}` });
  const role = potType === "soil_pot" ? "soil_moisture" : "level_pot";
  await a.ok("POST", `/api/nodes/${id}/adopt`, {
    bindings: [{ entity_id: role, target_type: "system", target_id: sys.id, role }],
    ...body,
  });
  return sys;
}
const tplBody = (name: string) => ({
  name,
  icon: "x",
  pot_type: "soil_pot",
  ports: { a: "moisture", b: "soil_temp" },
  trigger: { mode: "after_days", days: 3 },
  button: "fed",
  report_s: 7200,
  light: null,
});
const backup = async (t: TestApp) => {
  const out = sink();
  await writeBackup(t.db, t.app.config, out.stream);
  const file = join(await mkdtemp(join(tmpdir(), "rhizel-potnodes-")), "b.tar.gz");
  await writeFile(file, out.bytes());
  return file;
};

beforeAll(async () => {
  [src, dst, old] = await Promise.all([
    makeTestApp({ nodes: true, species: true }),
    makeTestApp({ nodes: true, species: true }),
    makeTestApp({ nodes: true, species: true }),
  ]);
  tpl = await a.ok("POST", "/api/node-templates", tplBody("Windowsill"), 201);
  const sys = await adopt(REAL_SOIL, "soil_pot", { template: { id: tpl.id } });
  const plantRow = await a.plant({ type: "site", id: sys.sites[0]!.id });
  plantId = plantRow.id;
  await src.db
    .update(plant)
    .set({ careOverrides: { vegetative: { dry_pct: 41 } }, drySuggestAfter: dryAfter })
    .where(eq(plant.id, plantId));
  await adopt(REAL_KRATKY, "kratky", { template: { builtin: "kratky" } });
  const gone = await a.ok("POST", "/api/node-templates", tplBody("Gone soon"), 201);
  await adopt(DELETED_TPL, "soil_pot", { template: { id: gone.id } });
  await a.ok("DELETE", `/api/node-templates/${gone.id}`, undefined, 204);
  await seedMeta(src, potMeta(SIM));
  await src.db
    .update(node)
    .set({ simulated: true, sim: { kind: "pot" }, templateId: tpl.id, potTrigger: { mode: "now" } })
    .where(eq(node.id, SIM));
}, 90_000);
afterAll(async () => {
  await Promise.all([src?.close(), dst?.close(), old?.close()]);
});

describe("export", () => {
  it("lists node_templates before nodes, and leaves out a simulated node", async () => {
    const { tables } = await a.ok("GET", "/api/export.json");
    const names = Object.keys(tables);
    expect(names.indexOf("node_templates")).toBeGreaterThanOrEqual(0);
    expect(names.indexOf("node_templates")).toBeLessThan(names.indexOf("nodes"));
    expect(tables.node_templates.map((r: { name: string }) => r.name)).toEqual(["Windowsill"]);
    const ids = tables.nodes.map((r: { id: string }) => r.id);
    expect(ids).toContain(REAL_SOIL);
    expect(ids).not.toContain(SIM);
  });
});

describe("backup and restore", () => {
  it("keeps a template, nodes pointing at it and at a built-in key, their pot settings and a plant's dry level", async () => {
    const file = await backup(src);
    const report = await withActor(USER, () => restoreBackup(dst.db, dst.app.config, dst.app.backupLock, file));
    expect(report.counts.node_templates).toBe(1);
    const [t] = (await dst.db.execute(
      sql`SELECT id, name, ports, trigger, button, report_s FROM node_template`,
    )) as unknown as {
      id: string;
      name: string;
      ports: unknown;
      trigger: unknown;
      button: string;
      report_s: number;
    }[];
    expect(t).toMatchObject({
      id: tpl.id,
      name: "Windowsill",
      ports: { a: "moisture", b: "soil_temp" },
      trigger: { mode: "after_days", days: 3 },
      button: "fed",
      report_s: 7200,
    });
    const rows = (await dst.db.execute(
      sql`SELECT id, template_id, template_key, pot_ports, pot_trigger, pot_button FROM node ORDER BY id`,
    )) as unknown as Record<string, unknown>[];
    const by = (id: string) => rows.find((r) => r.id === id)!;
    expect(by(REAL_SOIL)).toMatchObject({
      template_id: tpl.id,
      template_key: null,
      pot_ports: { a: "moisture", b: "soil_temp" },
      pot_trigger: { mode: "after_days", days: 3 },
      pot_button: "fed",
    });
    expect(by(REAL_KRATKY)).toMatchObject({ template_id: null, template_key: "kratky" });
    expect(rows.find((r) => r.id === SIM)).toBeUndefined();
    const [p] = (await dst.db.execute(
      sql`SELECT care_overrides, dry_suggest_after FROM plant WHERE id = ${plantId}`,
    )) as unknown as { care_overrides: unknown; dry_suggest_after: string }[];
    expect(p?.care_overrides).toEqual({ vegetative: { dry_pct: 41 } });
    expect(new Date(p!.dry_suggest_after).toISOString()).toBe(dryAfter.toISOString());
  });

  it("a node whose template was deleted restores with its own copy", async () => {
    const [n] = (await dst.db.execute(
      sql`SELECT template_id, template_key, pot_ports, pot_trigger, pot_button FROM node WHERE id = ${DELETED_TPL}`,
    )) as unknown as Record<string, unknown>[];
    expect(n).toMatchObject({
      template_id: null,
      template_key: null,
      pot_ports: { a: "moisture", b: "soil_temp" },
      pot_trigger: { mode: "after_days", days: 3 },
      pot_button: "fed",
    });
  });
});

describe("a backup from before the pot node migration", () => {
  it("restores with no pot settings, no templates, and the trigger off the migration gives a pot node", async () => {
    const manifest = {
      app: "rhizel",
      format: 1,
      version: "0.5.0",
      commit: null,
      migration: 30,
      created_at: "2026-12-10T10:00:00.000Z",
      counts: { nodes: 1, photo_files: 0 },
      missing_photos: [],
    };
    const oldNode = {
      id: "rz-pot-0a0a0a",
      name: "Old pot node",
      role: "pot",
      status: "waiting",
      simulated: false,
      power: "battery",
      conn: "unknown",
      credential: "outside",
      created_at: "2026-12-01T10:00:00.000Z",
    };
    const dir = await mkdtemp(join(tmpdir(), "rhizel-potnodes-old-"));
    const file = join(dir, "old.tar.gz");
    await writeFile(
      file,
      await writeTarGz([
        { name: "rhizel-backup.json", data: JSON.stringify(manifest) },
        { name: "data.json", data: JSON.stringify({ tables: { nodes: [oldNode] } }) },
      ]),
    );
    await withActor(USER, () => restoreBackup(old.db, old.app.config, old.app.backupLock, file));
    const [n] = (await old.db.execute(
      sql`SELECT id, template_id, template_key, pot_ports, pot_trigger, pot_button FROM node`,
    )) as unknown as Record<string, unknown>[];
    expect(n).toEqual({
      id: "rz-pot-0a0a0a",
      template_id: null,
      template_key: null,
      pot_ports: null,
      pot_trigger: { mode: "off" },
      pot_button: null,
    });
    const [c] = (await old.db.execute(sql`SELECT count(*)::int AS n FROM node_template`)) as unknown as { n: number }[];
    expect(c?.n).toBe(0);
  });
});
