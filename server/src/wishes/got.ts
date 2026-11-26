import { type Species, WISH_MESSAGES, type WishForm, wishName } from "@rhizel/shared";
import { eq, inArray } from "drizzle-orm";
import { record } from "../activity/record.js";
import type { Executor } from "../db/client.js";
import { species, wish } from "../db/schema.js";
import { ConflictError, HttpError, NotFoundError } from "../errors.js";

// Got it lives apart from the wish service: plants and packets call it, and the wish service needs plants' species.

export type WishRow = typeof wish.$inferSelect;

export const invalid = (message: string) => new HttpError(400, "invalid_input", message);

export async function commonNames(tx: Executor, rows: WishRow[]): Promise<(id: string) => string> {
  const ids = [...new Set(rows.flatMap((r) => (r.speciesId ? [r.speciesId] : [])))];
  const sp = ids.length
    ? await tx.select({ id: species.id, data: species.data }).from(species).where(inArray(species.id, ids))
    : [];
  const byId = new Map(sp.map((s) => [s.id, (s.data as Species).names.common]));
  return (id) => byId.get(id) ?? id;
}

const toNames = (r: WishRow) => ({ cultivar: r.cultivar, species_id: r.speciesId, species_text: r.speciesText });

/** The wish in activity entries: its cultivar, else the species' common name, else what the grower wrote. */
export async function wishTarget(tx: Executor, row: WishRow) {
  const common = await commonNames(tx, [row]);
  return { target: { type: "wish", id: row.id, label: wishName(toNames(row), common) } };
}

/** The wish row, locked for the rest of the transaction. */
export async function lockWish(tx: Executor, id: string): Promise<WishRow> {
  const [row] = await tx.select().from(wish).where(eq(wish.id, id)).for("update");
  if (!row) throw new NotFoundError("No such wish");
  return row;
}

/**
 * The wish became a packet or a plant. Locks the wish, so two at once can't both get it:
 * the second finds it got and fails with 409. A wish that only had a written species is linked to the
 * species the packet or plant got (design: wishlist, "linked later").
 */
export async function markGot(
  tx: Executor,
  id: string,
  link: ({ packetId: string } | { plantId: string }) & { speciesId: string },
): Promise<void> {
  const row = await lockWish(tx, id);
  if (row.gotAt) throw new ConflictError(WISH_MESSAGES.alreadyGot);
  const isPacket = "packetId" in link;
  const wanted = isPacket ? row.form === "seeds" : row.form !== "seeds";
  if (!wanted) throw invalid(WISH_MESSAGES.formMismatch(row.form as WishForm));
  const linkSpecies = !row.speciesId && !!row.speciesText;
  await tx
    .update(wish)
    .set({
      gotAt: new Date(),
      gotPacketId: isPacket ? link.packetId : null,
      gotPlantId: isPacket ? null : link.plantId,
      ...(linkSpecies && { speciesId: link.speciesId, speciesText: null }),
    })
    .where(eq(wish.id, id));
  await record(tx, {
    action: "wish.got",
    ...(await wishTarget(tx, row)),
    data: isPacket ? { packet_id: link.packetId } : { plant_id: link.plantId },
  });
}
