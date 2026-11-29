import { BACKUP_SETTING_KEYS } from "@rhizel/shared";
import { getTableColumns, inArray, type SQL } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import type { Db } from "../db/client.js";
import * as s from "../db/schema.js";
import { EXPORT_TABLES } from "../export/service.js";

type Source = { table: PgTable; where?: SQL };

const { settings: _effective, ...rest } = EXPORT_TABLES;

/**
 * What a backup holds, in insert order (design: backup & restore). The export's tables, but every journal entry
 * (soft-deleted ones can still be restored in the app) and the stored grower settings instead of effective values.
 * Never: access keys, notification targets, push devices, the notify log, instance-only settings.
 * `journal` keeps its export place, before photos: a note's photo needs its note there (the plant reference guard).
 */
export const BACKUP_TABLES = {
  ...rest,
  journal: { table: s.journalEntry },
  settings: { table: s.setting, where: inArray(s.setting.key, [...BACKUP_SETTING_KEYS]) },
} satisfies Record<string, Source>;
type BackupTable = keyof typeof BACKUP_TABLES;
export type BackupData = Record<string, Record<string, unknown>[]>;

/** A table's columns: the Drizzle key, the database name and the column itself. */
const columnsOf = (table: PgTable) =>
  Object.entries(getTableColumns(table)).map(([key, column]) => ({ key, name: column.name, column }));

/** Every backed-up row, keyed by database column name, read in one consistent snapshot. */
export async function collectData(db: Db): Promise<BackupData> {
  return db.transaction(
    async (tx) => {
      const out: BackupData = {};
      for (const [name, src] of Object.entries(BACKUP_TABLES) as [BackupTable, Source][]) {
        const cols = columnsOf(src.table);
        const rows = (await tx.select().from(src.table).where(src.where)) as Record<string, unknown>[];
        out[name] = rows.map((r) => Object.fromEntries(cols.map((c) => [c.name, r[c.key]])));
      }
      return out;
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}
