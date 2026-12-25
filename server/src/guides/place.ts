import type { GuideTarget } from "@rhizel/shared";
import { eq } from "drizzle-orm";
import { placeOf } from "../activity/record.js";
import type { Executor } from "../db/client.js";
import { area } from "../db/schema.js";

/** The room of the covered thing, for Activity's place filter. */
export async function guidePlace(db: Executor, r: { type: GuideTarget; id: string }): Promise<string | null> {
  if (r.type === "species" || r.type === "node") return null;
  if (r.type === "area") {
    const [a] = await db.select({ id: area.locationId }).from(area).where(eq(area.id, r.id));
    return a?.id ?? null;
  }
  return placeOf(db, { type: r.type, id: r.id });
}
