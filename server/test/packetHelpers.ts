import { seedBatch } from "../src/db/schema.js";
import type { TestApp } from "./helpers.js";

/** A seed packet to sow from (count unknown unless given). Returns its id. */
export async function packetFor(
  t: TestApp,
  species_id: string,
  extra: { cultivar?: string; source?: string; count_kind?: string; count?: number } = {},
): Promise<string> {
  const res = await t.app.inject({
    method: "POST",
    url: "/api/packets",
    headers: { cookie: t.cookie },
    payload: { species_id, count_kind: "unknown", ...extra },
  });
  if (res.statusCode !== 201) throw new Error(`packet: ${res.statusCode} ${res.body}`);
  return res.json().id as string;
}

/** A batch as sown before packets existed (no packet, free-text source): straight into the table. */
export async function oldBatch(
  t: TestApp,
  v: {
    vessel_id: string;
    species_id: string;
    sown_count: number;
    sown_at?: string;
    cultivar?: string;
    seed_source?: string;
  },
): Promise<string> {
  const [row] = await t.db
    .insert(seedBatch)
    .values({
      vesselId: v.vessel_id,
      speciesId: v.species_id,
      sownCount: v.sown_count,
      sownAt: v.sown_at ?? "2026-08-01",
      cultivar: v.cultivar ?? null,
      seedSource: v.seed_source ?? null,
    })
    .returning();
  return row!.id;
}
