import {
  WISH_MESSAGES,
  type WishForm,
  type WishInput,
  type WishPatch,
  type WishView,
  wishNameProblem,
  wishReady,
} from "@rhizel/shared";
import { desc, eq } from "drizzle-orm";
import { changes, record } from "../activity/record.js";
import type { Db, Executor } from "../db/client.js";
import { plant, seedPacket, wish } from "../db/schema.js";
import { ConflictError, invalid, NotFoundError } from "../errors.js";
import { loadSpecies } from "../plants/service.js";
import { applyGot, assertGettable, lockWish, type WishRow, wishTarget } from "./got.js";

/** The stored first-of-month date as "YYYY-MM". */
const monthOf = (r: WishRow) => r.fromMonth?.slice(0, 7) ?? null;

function toWishView(r: WishRow, today: string): WishView {
  const fromMonth = monthOf(r);
  return {
    id: r.id,
    species_id: r.speciesId,
    species_text: r.speciesText,
    cultivar: r.cultivar,
    form: r.form as WishForm,
    source: r.source,
    link: r.link,
    from_month: fromMonth,
    notes: r.notes,
    ready: wishReady(fromMonth, today),
    got_at: r.gotAt?.toISOString() ?? null,
    got_packet_id: r.gotPacketId,
    got_plant_id: r.gotPlantId,
    created_at: r.createdAt.toISOString(),
  };
}

/** Ready (newest first), then Waiting (soonest month first, then newest); with include_got, Got (latest first). */
export async function listWishes(db: Db, q: { include_got?: boolean }, today: string): Promise<WishView[]> {
  const rows = await db.select().from(wish).orderBy(desc(wish.createdAt));
  const views = rows.map((r) => toWishView(r, today));
  const open = views.filter((v) => !v.got_at);
  const ready = open.filter((v) => v.ready);
  const waiting = open
    .filter((v) => !v.ready)
    .sort((a, b) => (a.from_month! === b.from_month! ? 0 : a.from_month! < b.from_month! ? -1 : 1));
  if (!q.include_got) return [...ready, ...waiting];
  const got = views.filter((v) => v.got_at).sort((a, b) => b.got_at!.localeCompare(a.got_at!));
  return [...ready, ...waiting, ...got];
}

export async function getWish(tx: Executor, id: string, today: string): Promise<WishView> {
  const [row] = await tx.select().from(wish).where(eq(wish.id, id));
  if (!row) throw new NotFoundError("No such wish");
  return toWishView(row, today);
}

const monthStart = (m: string | null | undefined) => (m ? `${m}-01` : null);

export async function createWish(db: Db, input: WishInput, today: string): Promise<WishView> {
  return db.transaction(async (tx) => {
    if (input.species_id) await loadSpecies(tx, input.species_id);
    const [row] = await tx
      .insert(wish)
      .values({
        speciesId: input.species_id ?? null,
        speciesText: input.species_text ?? null,
        cultivar: input.cultivar || null,
        form: input.form,
        source: input.source || null,
        link: input.link ?? null,
        fromMonth: monthStart(input.from_month),
        notes: input.notes || null,
      })
      .returning();
    await record(tx, {
      action: "wish.create",
      ...(await wishTarget(tx, row!)),
      data: { form: row!.form },
    });
    return toWishView(row!, today);
  });
}

const WISH_KEYS = ["species_id", "species_text", "cultivar", "form", "source", "link", "from_month", "notes"] as const;
type WishFields = Pick<WishView, (typeof WISH_KEYS)[number]>;

const fieldsOf = (r: WishRow): WishFields => ({
  species_id: r.speciesId,
  species_text: r.speciesText,
  cultivar: r.cultivar,
  form: r.form as WishForm,
  source: r.source,
  link: r.link,
  from_month: monthOf(r),
  notes: r.notes,
});

export async function patchWish(db: Db, id: string, input: WishPatch, today: string): Promise<WishView> {
  return db.transaction(async (tx) => {
    const old = await lockWish(tx, id);
    const before = fieldsOf(old);
    const text = (v: string | null | undefined, prev: string | null) => (v !== undefined ? v || null : prev);
    // Setting one species field and leaving the other out swaps them: the other is cleared.
    const swapToId = !!input.species_id && input.species_text === undefined;
    const swapToText = !!input.species_text && input.species_id === undefined;
    const after: WishFields = {
      species_id: input.species_id !== undefined ? input.species_id : swapToText ? null : before.species_id,
      species_text: swapToId ? null : text(input.species_text, before.species_text),
      cultivar: text(input.cultivar, before.cultivar),
      form: input.form ?? before.form,
      source: text(input.source, before.source),
      link: text(input.link, before.link),
      from_month: input.from_month !== undefined ? input.from_month : before.from_month,
      notes: text(input.notes, before.notes),
    };
    const problem = wishNameProblem(after);
    if (problem) throw invalid(problem);
    if (old.gotAt && after.form !== before.form) throw new ConflictError(WISH_MESSAGES.formLocked);
    if (after.species_id && after.species_id !== old.speciesId) await loadSpecies(tx, after.species_id);
    // The grower chose the species themselves: put back no longer restores what got linked over.
    const speciesChanged = after.species_id !== before.species_id || after.species_text !== before.species_text;
    const [row] = await tx
      .update(wish)
      .set({
        speciesId: after.species_id,
        speciesText: after.species_text,
        cultivar: after.cultivar,
        form: after.form,
        source: after.source,
        link: after.link,
        fromMonth: monthStart(after.from_month),
        notes: after.notes,
        ...(speciesChanged && { gotSpeciesText: null }),
      })
      .where(eq(wish.id, id))
      .returning();
    const diff = changes(before, after, WISH_KEYS);
    if (diff) await record(tx, { action: "wish.update", ...(await wishTarget(tx, row!)), data: { changes: diff } });
    return toWishView(row!, today);
  });
}

export async function deleteWish(db: Db, id: string): Promise<{ deleted: true }> {
  await db.transaction(async (tx) => {
    const row = await lockWish(tx, id);
    const target = await wishTarget(tx, row);
    await tx.delete(wish).where(eq(wish.id, id));
    await record(tx, { action: "wish.delete", ...target });
  });
  return { deleted: true };
}

/**
 * Marks a wish got with a packet or plant already in the app (assistants use this). The wish is locked and checked
 * first, then the packet or plant is locked against a racing delete (same order as a delete's SET NULL cascade).
 */
export async function gotWish(
  db: Db,
  id: string,
  got: { packet_id?: string | undefined; plant_id?: string | undefined },
  today: string,
): Promise<WishView> {
  return db.transaction(async (tx) => {
    const row = await lockWish(tx, id);
    if (got.packet_id) {
      assertGettable(row, "packet");
      const [p] = await tx
        .select({ speciesId: seedPacket.speciesId })
        .from(seedPacket)
        .where(eq(seedPacket.id, got.packet_id))
        .for("key share");
      if (!p) throw invalid("No such packet");
      await applyGot(tx, row, { packetId: got.packet_id, speciesId: p.speciesId });
    } else {
      assertGettable(row, "plant");
      const [p] = await tx
        .select({ speciesId: plant.speciesId })
        .from(plant)
        .where(eq(plant.id, got.plant_id!))
        .for("key share");
      if (!p) throw invalid("No such plant");
      await applyGot(tx, row, { plantId: got.plant_id!, speciesId: p.speciesId });
    }
    return getWish(tx, id, today);
  });
}

/** Undoes a got: the wish is open again, and a species linked at got time goes back to what the grower wrote. */
export async function putBack(db: Db, id: string, today: string): Promise<WishView> {
  return db.transaction(async (tx) => toWishView(await putBackIn(tx, id), today));
}

/** `putBack` inside the caller's transaction (undoing the plant it was got as). */
export async function putBackIn(tx: Executor, id: string): Promise<WishRow> {
  const old = await lockWish(tx, id);
  if (!old.gotAt) throw new ConflictError(WISH_MESSAGES.notGot);
  const restore = old.gotSpeciesText !== null;
  const [row] = await tx
    .update(wish)
    .set({
      gotAt: null,
      gotPacketId: null,
      gotPlantId: null,
      gotSpeciesText: null,
      ...(restore && { speciesId: null, speciesText: old.gotSpeciesText }),
    })
    .where(eq(wish.id, id))
    .returning();
  await record(tx, {
    action: "wish.back",
    ...(await wishTarget(tx, row!)),
    ...(restore && {
      data: { changes: { species_id: [old.speciesId, null], species_text: [null, old.gotSpeciesText] } },
    }),
  });
  return row!;
}
