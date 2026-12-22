import { and, eq, ne } from "drizzle-orm";
import type { Executor } from "../db/client.js";
import { reservoir, site, system } from "../db/schema.js";

/** A retired system's water is nobody's concern, unless another system still stands on the same reservoir. */
export async function inUse(db: Executor, type: "system" | "reservoir", id: string): Promise<boolean> {
  const live = and(eq(system.id, type === "system" ? id : reservoir.systemId), ne(system.status, "retired"));
  if (type === "system") return (await db.select({ id: system.id }).from(system).where(live).limit(1)).length > 0;
  const own = db.select({ id: system.id }).from(reservoir).innerJoin(system, live).where(eq(reservoir.id, id));
  if ((await own.limit(1)).length) return true;
  const shared = db
    .select({ id: system.id })
    .from(site)
    .innerJoin(system, and(eq(system.id, site.systemId), ne(system.status, "retired")))
    .where(and(eq(site.reservoirId, id), eq(site.status, "active")));
  return (await shared.limit(1)).length > 0;
}
