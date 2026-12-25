import { HEAT_SINCE_KEY } from "@rhizel/shared";
import { eq, getTableColumns, isNull, type SQL, sql } from "drizzle-orm";
import type { PgColumn, PgTable } from "drizzle-orm/pg-core";
import { clockNow } from "../clock.js";
import type { Config } from "../config.js";
import type { Executor } from "../db/client.js";
import * as s from "../db/schema.js";
import { getSettings } from "../settings/service.js";
import { testNodeIds } from "../sim/testData.js";

/** `blank`: columns (Drizzle keys) always written as null. */
type Source = { table: PgTable; where?: SQL; blank?: readonly string[] };

/** Rows of nodes whose data isn't test data: not simulated, or attached to a normal system (sim/testData.ts). */
const realNode = (col: PgColumn) => sql`${col} NOT IN (${testNodeIds})`;

/** A row by database column name, with the source's blanked columns as null. */
export const rowOut = (src: Source, cols: [string, PgColumn][], r: Record<string, unknown>) =>
  Object.fromEntries(cols.map(([k, c]) => [c.name, src.blank?.includes(k) ? null : r[k]]));

/** Export name → table, in this order. Secrets (channel.*, vapid, push devices) and notify_log stay out. */
export const EXPORT_TABLES = {
  rooms: { table: s.location },
  /** Before systems and vessels: they point at their area. */
  areas: { table: s.area },
  racks: { table: s.rack },
  systems: { table: s.system },
  reservoirs: { table: s.reservoir },
  sites: { table: s.site },
  species: { table: s.species },
  system_log: { table: s.systemLog },
  vessels: { table: s.vessel },
  seed_packets: { table: s.seedPacket },
  seed_batches: { table: s.seedBatch },
  batch_counts: { table: s.batchCount },
  plants: { table: s.plant },
  placements: { table: s.placement },
  plant_stages: { table: s.plantStage },
  plant_recoveries: { table: s.plantRecovery },
  harvests: { table: s.harvest },
  health_issues: { table: s.healthIssue },
  treatments: { table: s.treatment },
  health_scores: { table: s.healthScore },
  journal: { table: s.journalEntry, where: isNull(s.journalEntry.deletedAt) },
  guides: { table: s.guide },
  photos: { table: s.photo },
  maintenance: { table: s.maintenance },
  readings: { table: s.manualReading },
  care_rules: { table: s.careRule },
  tasks: { table: s.task },
  /** The grower's targets (M5a), not those of test systems. */
  targets: { table: s.target, where: sql`${s.target.systemId} NOT IN (SELECT id FROM system WHERE is_test)` },
  /** Sensor alerts, open and closed (M5a); test ones stay out. JSON only. */
  alerts: { table: s.alert, where: eq(s.alert.test, false) },
  /** Before nodes: a node points at its template. Grower data (MG). */
  node_templates: { table: s.nodeTemplate },
  /**
   * Nodes (M2): real ones only. Simulated nodes and everything of theirs stay out (design §7), unless one is
   * attached to a normal system (RHIZEL_DEV_SIM_NODES). The simulator's state and login (`sim`) never leave.
   */
  nodes: { table: s.node, where: realNode(s.node.id), blank: ["sim"] },
  commissioning: {
    table: s.commissioning,
    where: sql`${s.commissioning.nodeId} IS NULL OR ${realNode(s.commissioning.nodeId)}`,
  },
  entities: { table: s.entity, where: realNode(s.entity.nodeId) },
  bindings: { table: s.binding, where: realNode(s.binding.nodeId) },
  calibrations: { table: s.calibration, where: realNode(s.calibration.nodeId) },
  safety_tests: { table: s.safetyTest, where: realNode(s.safetyTest.nodeId) },
  node_configs: { table: s.nodeConfig, where: realNode(s.nodeConfig.nodeId) },
  node_events: { table: s.nodeEvent, where: realNode(s.nodeEvent.nodeId) },
  /** Raw node values (the last 30 days) and hourly averages. JSON only. */
  samples: { table: s.sample, where: realNode(s.sample.nodeId) },
  samples_hourly: { table: s.sample1h, where: realNode(s.sample1h.nodeId) },
  /** Who changed what (MB-1). JSON only. Not what the simulator did. */
  activity: {
    table: s.activity,
    // A real node's row is never deleted (removed ones stay); a node row that's gone was a simulated one.
    where: sql`${s.activity.action} NOT LIKE 'sim.%' AND NOT coalesce(${s.activity.targetType} = 'node' AND (${s.activity.targetId} IN (${testNodeIds}) OR ${s.activity.targetId} NOT IN (SELECT id FROM node)), false)`,
  },
  /** The effective Settings values (defaults included), never the stored channel secrets. */
  settings: { table: s.setting },
  /** The wishlist: open and got wishes. */
  wishes: { table: s.wish },
  /** Developer-mode notes about the app itself (screenshots stay in the photos folder, not here). */
  feedback: { table: s.feedback },
  /** Gear. Insert order: these must come after maintenance, treatments and the product tables they reference. */
  equipment: { table: s.equipment },
  /** Cameras' picture and live video addresses (after equipment); never their logins, which are typed again after a restore. */
  cameras: { table: s.camera, blank: ["username", "secret", "refusedAt"] },
  /** Their timelapse pictures (after equipment); the files are in a backup. */
  camera_stills: { table: s.cameraStill },
  equipment_serves: { table: s.equipmentServes },
  /** Lights' beside tags (after equipment). */
  light_beside: { table: s.lightBeside },
  /** Each equipment's electricity periods (after equipment). */
  equipment_periods: { table: s.equipmentPeriod },
  /** Hand readings of light and heater probe temperature; their targets (areas, systems, vessels, plants, equipment) come first. */
  env_readings: { table: s.envReading },
  /**
   * External devices (MQ), after the places and equipment their readings sit on. Broker logins: names, usernames and
   * prefixes only (a password is never stored). Device values: raw ones (kept 30 days) and hourly averages, JSON only.
   */
  ext_logins: { table: s.extLogin },
  ext_devices: { table: s.extDevice },
  ext_mappings: { table: s.extMapping },
  ext_samples: { table: s.extSample },
  ext_samples_hourly: { table: s.extSample1h },
  /** Costs. Before the product tables: a container points at the purchase line it was bought on (purchase, then lines, then shares). */
  purchases: { table: s.purchase },
  purchase_lines: { table: s.purchaseLine },
  purchase_shares: { table: s.purchaseShare },
  energy_prices: { table: s.energyPrice },
  market_prices: { table: s.marketPrice },
  products: { table: s.product },
  product_containers: { table: s.productContainer },
  product_uses: { table: s.productUse },
} satisfies Record<string, Source>;
export type ExportTable = keyof typeof EXPORT_TABLES;

/** Rows of one export table with the database's snake_case column names. */
export async function exportRows(
  db: Executor,
  config: Config,
  name: ExportTable,
): Promise<{ columns: string[]; rows: Record<string, unknown>[] }> {
  if (name === "settings") {
    const heat = await db.select().from(s.setting).where(eq(s.setting.key, HEAT_SINCE_KEY));
    return {
      columns: ["key", "value"],
      rows: [
        ...Object.entries(await getSettings(db, config)).map(([key, value]) => ({ key, value })),
        ...heat.map(({ key, value }) => ({ key, value })),
      ],
    };
  }
  const src: Source = EXPORT_TABLES[name];
  const cols = Object.entries(getTableColumns(src.table));
  const rows = (await db.select().from(src.table).where(src.where)) as Record<string, unknown>[];
  return {
    columns: cols.map(([, c]) => c.name),
    rows: rows.map((r) => rowOut(src, cols, r)),
  };
}

export async function exportAll(db: Executor, config: Config, now = clockNow()) {
  const tables: Record<string, Record<string, unknown>[]> = {};
  for (const name of Object.keys(EXPORT_TABLES) as ExportTable[])
    tables[name] = (await exportRows(db, config, name)).rows;
  return { app: "rhizel", version: config.build.version, exported_at: now.toISOString(), tables };
}

/**
 * One CSV cell. Text starting with `=`, `+`, `-`, `@`, a tab or a carriage return gets a leading `'` so a
 * spreadsheet shows it as text instead of running it as a formula (OWASP CSV injection). Only strings are
 * guarded: numbers, dates and the rest are written by this code and stay as they are. The prefix goes on
 * before quoting.
 */
export const csvCell = (v: unknown): string => {
  if (v === null || v === undefined) return "";
  let text = v instanceof Date ? v.toISOString() : typeof v === "object" ? JSON.stringify(v) : String(v);
  if (typeof v === "string" && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
};

/** RFC 4180 CSV with a BOM (so Excel reads UTF-8), CRLF line ends. */
export function toCsv(columns: string[], rows: Record<string, unknown>[]): string {
  return `\uFEFF${[columns, ...rows.map((r) => columns.map((c) => r[c]))].map((line) => line.map(csvCell).join(",")).join("\r\n")}\r\n`;
}
