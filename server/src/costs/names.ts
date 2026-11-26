import type { Species } from "@rhizel/shared";
import { inArray } from "drizzle-orm";
import type { Executor } from "../db/client.js";
import { plant, seedBatch, type seedPacket, species, system, vessel } from "../db/schema.js";
import { loadSpecies } from "../plants/service.js";

/** "Hot pepper 'Habanada'", like a batch's label. */
export async function packetTarget(tx: Executor, row: typeof seedPacket.$inferSelect) {
  const sp = await loadSpecies(tx, row.speciesId);
  const label = row.cultivar ? `${sp.names.common} '${row.cultivar}'` : sp.names.common;
  return { target: { type: "packet", id: row.id, label } };
}

/** "Hot pepper 'Habanada'", like a batch's activity label. */
const batchName = (cultivar: string | null, common: string) => (cultivar ? `${common} '${cultivar}'` : common);

/** Target names for use rows: one lookup per target type present. */
export async function useTargetNames(tx: Executor, uses: { targetType: string; targetId: string }[]) {
  const names = new Map<string, string>();
  const plain = (table: typeof system | typeof vessel | typeof plant) => (ids: string[]) =>
    tx.select({ id: table.id, name: table.name }).from(table).where(inArray(table.id, ids));
  const lookups: Record<string, (ids: string[]) => Promise<{ id: string; name: string }[]>> = {
    system: plain(system),
    vessel: plain(vessel),
    plant: plain(plant),
    batch: async (ids) => {
      const batches = await tx
        .select({ id: seedBatch.id, cultivar: seedBatch.cultivar, speciesId: seedBatch.speciesId })
        .from(seedBatch)
        .where(inArray(seedBatch.id, ids));
      if (batches.length === 0) return [];
      const sp = await tx
        .select({ id: species.id, data: species.data })
        .from(species)
        .where(inArray(species.id, [...new Set(batches.map((b) => b.speciesId))]));
      const common = new Map(sp.map((x) => [x.id, (x.data as Species).names.common]));
      return batches.map((b) => ({ id: b.id, name: batchName(b.cultivar, common.get(b.speciesId) ?? b.speciesId) }));
    },
  };
  await Promise.all(
    Object.entries(lookups).map(async ([type, find]) => {
      const ids = [...new Set(uses.filter((u) => u.targetType === type).map((u) => u.targetId))];
      if (ids.length === 0) return;
      for (const r of await find(ids)) names.set(`${type}:${r.id}`, r.name);
    }),
  );
  return (type: string, id: string) => names.get(`${type}:${id}`) ?? "";
}
