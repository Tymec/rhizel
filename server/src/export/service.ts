import { getTableColumns, isNull, type SQL } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import type { Config } from "../config.js";
import type { Executor } from "../db/client.js";
import * as s from "../db/schema.js";
import { getSettings } from "../settings/service.js";

type Source = { table: PgTable; where?: SQL };

/** Export name → table, in this order. Secrets (channel.*, vapid, push devices) and notify_log stay out. */
export const EXPORT_TABLES = {
  rooms: { table: s.location },
  racks: { table: s.rack },
  systems: { table: s.system },
  reservoirs: { table: s.reservoir },
  sites: { table: s.site },
  species: { table: s.species },
  commissioning: { table: s.commissioning },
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
  photos: { table: s.photo },
  maintenance: { table: s.maintenance },
  readings: { table: s.manualReading },
  care_rules: { table: s.careRule },
  tasks: { table: s.task },
  /** Who changed what (MB-1). JSON only. */
  activity: { table: s.activity },
  /** The effective Settings values (defaults included), never the stored channel secrets. */
  settings: { table: s.setting },
} satisfies Record<string, Source>;
export type ExportTable = keyof typeof EXPORT_TABLES;

/** Rows of one export table with the database's snake_case column names. */
export async function exportRows(
  db: Executor,
  config: Config,
  name: ExportTable,
): Promise<{ columns: string[]; rows: Record<string, unknown>[] }> {
  if (name === "settings")
    return {
      columns: ["key", "value"],
      rows: Object.entries(await getSettings(db, config)).map(([key, value]) => ({ key, value })),
    };
  const src: Source = EXPORT_TABLES[name];
  const cols = Object.entries(getTableColumns(src.table));
  const rows = (await db.select().from(src.table).where(src.where)) as Record<string, unknown>[];
  return {
    columns: cols.map(([, c]) => c.name),
    rows: rows.map((r) => Object.fromEntries(cols.map(([k, c]) => [c.name, r[k]]))),
  };
}

export async function exportAll(db: Executor, config: Config, now = new Date()) {
  const tables: Record<string, Record<string, unknown>[]> = {};
  for (const name of Object.keys(EXPORT_TABLES) as ExportTable[])
    tables[name] = (await exportRows(db, config, name)).rows;
  return { app: "rhizel", version: config.build.version, exported_at: now.toISOString(), tables };
}

const cell = (v: unknown): string => {
  if (v === null || v === undefined) return "";
  const text = v instanceof Date ? v.toISOString() : typeof v === "object" ? JSON.stringify(v) : String(v);
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
};

/** RFC 4180 CSV with a BOM (so Excel reads UTF-8), CRLF line ends. */
export function toCsv(columns: string[], rows: Record<string, unknown>[]): string {
  return `\uFEFF${[columns, ...rows.map((r) => columns.map((c) => r[c]))].map((line) => line.map(cell).join(",")).join("\r\n")}\r\n`;
}
