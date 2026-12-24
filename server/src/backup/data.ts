import { BACKUP_SETTING_KEYS } from "@rhizel/shared";
import { getTableColumns, inArray, type SQL, sql } from "drizzle-orm";
import type { PgColumn, PgTable } from "drizzle-orm/pg-core";
import type { Db } from "../db/client.js";
import * as s from "../db/schema.js";
import { EXPORT_TABLES, rowOut } from "../export/service.js";

type Source = { table: PgTable; where?: SQL; blank?: readonly string[] };

const { settings: _effective, ...rest } = EXPORT_TABLES;

/**
 * What a backup holds, in insert order (design: backup & restore). The export's tables, but every journal entry
 * (soft-deleted ones can still be restored in the app) and the stored grower settings instead of effective values.
 * Timelapse pictures only of cameras that want them in (`in_backups`); the writer reads their files from these rows.
 * Never: access keys, notification targets, push devices, the notify log, timelapse files still to remove, instance-only settings.
 * `journal` keeps its export place, before photos: a note's photo needs its note there (the plant reference guard).
 */
export const BACKUP_TABLES = {
  ...rest,
  journal: { table: s.journalEntry },
  camera_stills: {
    table: s.cameraStill,
    where: sql`${s.cameraStill.equipmentId} in (select ${s.camera.equipmentId} from ${s.camera} where ${s.camera.inBackups})`,
  },
  settings: { table: s.setting, where: inArray(s.setting.key, [...BACKUP_SETTING_KEYS]) },
} satisfies Record<string, Source>;
type BackupTable = keyof typeof BACKUP_TABLES;
export type BackupData = Record<string, Record<string, unknown>[]>;

/** Every backed-up row, keyed by database column name, read in one consistent snapshot. */
export async function collectData(db: Db): Promise<BackupData> {
  return db.transaction(
    async (tx) => {
      const out: BackupData = {};
      for (const [name, src] of Object.entries(BACKUP_TABLES) as [BackupTable, Source][]) {
        const cols: [string, PgColumn][] = Object.entries(getTableColumns(src.table));
        const rows = (await tx.select().from(src.table).where(src.where)) as Record<string, unknown>[];
        out[name] = rows.map((r) => rowOut(src, cols, r));
      }
      return out;
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}
