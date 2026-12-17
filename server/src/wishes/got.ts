import { type Species, WISH_MESSAGES, type WishForm, wishName } from "@rhizel/shared";
import { eq, inArray } from "drizzle-orm";
import { record } from "../activity/record.js";
import { clockNow } from "../clock.js";
import type { Executor } from "../db/client.js";
import { species, wish } from "../db/schema.js";
import { ConflictError, invalid, isForeignKeyViolation, NotFoundError } from "../errors.js";

// Marking a wish got lives apart from the wish service: plants and packets call it, and the wish service needs
// plants' species.

export type WishRow = typeof wish.$inferSelect;

/** Species ids to their common names (an unknown id names itself). */
export async function commonNames(tx: Executor, speciesIds: (string | null)[]): Promise<(id: string) => string> {
  const ids = [...new Set(speciesIds.filter((x): x is string => !!x))];
  const sp = ids.length
    ? await tx.select({ id: species.id, data: species.data }).from(species).where(inArray(species.id, ids))
    : [];
  const byId = new Map(sp.map((s) => [s.id, (s.data as Species).names.common]));
  return (id) => byId.get(id) ?? id;
}

const toNames = (r: WishRow) => ({ cultivar: r.cultivar, species_id: r.speciesId, species_text: r.speciesText });

/** The wish's display name: its cultivar, else the species' common name, else what the grower wrote. */
export async function wishLabel(tx: Executor, row: WishRow): Promise<string> {
  return wishName(toNames(row), await commonNames(tx, [row.speciesId]));
}

/** The wish in activity entries, named by `wishLabel`. */
export async function wishTarget(tx: Executor, row: WishRow) {
  return { target: { type: "wish", id: row.id, label: await wishLabel(tx, row) } };
}

/** The wish row, locked for the rest of the transaction. */
export async function lockWish(tx: Executor, id: string): Promise<WishRow> {
  const [row] = await tx.select().from(wish).where(eq(wish.id, id)).for("update");
  if (!row) throw new NotFoundError("No such wish");
  return row;
}

/** Refuses a wish that is already got (409), or one whose form doesn't become this (a seeds wish takes a packet). */
export function assertGettable(row: WishRow, as: "packet" | "plant"): void {
  if (row.gotAt) throw new ConflictError(WISH_MESSAGES.alreadyGot);
  const wanted = as === "packet" ? row.form === "seeds" : row.form !== "seeds";
  if (!wanted) throw invalid(WISH_MESSAGES.formMismatch(row.form as WishForm));
}

export type GotLink = ({ packetId: string } | { plantId: string }) & { speciesId: string };

/**
 * Marks a locked, gettable wish got. A wish that only had a written species is linked to the species the packet or
 * plant got (design: wishlist, "linked later"); the written text is kept in `got_species_text`, so put back restores it.
 */
export async function applyGot(tx: Executor, row: WishRow, link: GotLink): Promise<void> {
  const isPacket = "packetId" in link;
  const linkSpecies = !row.speciesId && !!row.speciesText;
  try {
    await tx
      .update(wish)
      .set({
        gotAt: clockNow(),
        gotPacketId: isPacket ? link.packetId : null,
        gotPlantId: isPacket ? null : link.plantId,
        ...(linkSpecies && { speciesId: link.speciesId, speciesText: null, gotSpeciesText: row.speciesText }),
      })
      .where(eq(wish.id, row.id));
  } catch (err) {
    // The packet or plant was deleted by a request that raced this one.
    if (isForeignKeyViolation(err)) throw invalid(isPacket ? "No such packet" : "No such plant");
    throw err;
  }
  await record(tx, {
    action: "wish.got",
    ...(await wishTarget(tx, row)),
    data: {
      ...(isPacket ? { packet_id: link.packetId } : { plant_id: link.plantId }),
      ...(linkSpecies && {
        changes: { species_text: [row.speciesText, null], species_id: [null, link.speciesId] },
      }),
    },
  });
}

/**
 * The wish became a new packet or plant (created in the same transaction). Locks the wish, so two at once can't both
 * get it: the second finds it got and fails with 409.
 */
export async function markGot(tx: Executor, id: string, link: GotLink): Promise<void> {
  const row = await lockWish(tx, id);
  assertGettable(row, "packetId" in link ? "packet" : "plant");
  await applyGot(tx, row, link);
}
