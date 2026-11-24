import { ne, sql } from "drizzle-orm";
import type { Executor } from "../db/client.js";
import * as s from "../db/schema.js";
import { BACKUP_TABLES } from "./data.js";

/** Tables whose rows don't make a Rhizel "used": settings, activity, and species (built-in ones are checked apart). */
const NOT_GROWER_DATA = new Set(["settings", "activity", "species"]);

/**
 * No grower data yet, so a backup may be restored here. Built-in species (synced at every start), settings,
 * notification channels, keys, push devices and activity don't count (design: backup & restore).
 */
export async function isEmpty(db: Executor): Promise<boolean> {
  const [own] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(s.species)
    .where(ne(s.species.source, "builtin"));
  if (own!.n > 0) return false;
  for (const [name, src] of Object.entries(BACKUP_TABLES)) {
    if (NOT_GROWER_DATA.has(name)) continue;
    const rows = await db.select({ one: sql`1` }).from(src.table).limit(1);
    if (rows.length) return false;
  }
  return true;
}
