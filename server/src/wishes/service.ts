import {
  type Species,
  WISH_MESSAGES,
  type WishForm,
  type WishInput,
  type WishPatch,
  type WishView,
  wishName,
  wishNameProblem,
  wishReady,
} from "@rhizel/shared";
import { desc, eq, inArray } from "drizzle-orm";
import { changes, record } from "../activity/record.js";
import type { Db, Executor } from "../db/client.js";
import { plant, seedPacket, species, wish } from "../db/schema.js";
import { ConflictError, HttpError, NotFoundError } from "../errors.js";
import { loadSpecies } from "../plants/service.js";

export type WishRow = typeof wish.$inferSelect;

const invalid = (message: string) => new HttpError(400, "invalid_input", message);

export async function commonNames(tx: Executor, rows: WishRow[]): Promise<(id: string) => string> {
  const ids = [...new Set(rows.flatMap((r) => (r.speciesId ? [r.speciesId] : [])))];
  const sp = ids.length
    ? await tx.select({ id: species.id, data: species.data }).from(species).where(inArray(species.id, ids))
    : [];
  const byId = new Map(sp.map((s) => [s.id, (s.data as Species).names.common]));
  return (id) => byId.get(id) ?? id;
}

/** The wish in activity entries: its cultivar, else the species' common name, else what the grower wrote. */
async function wishTarget(tx: Executor, row: WishRow) {
  const common = await commonNames(tx, [row]);
  return { target: { type: "wish", id: row.id, label: wishName(toNames(row), common) } };
}
const toNames = (r: WishRow) => ({ cultivar: r.cultivar, species_id: r.speciesId, species_text: r.speciesText });

export function toWishView(r: WishRow, today: string): WishView {
  const fromMonth = r.fromMonth?.slice(0, 7) ?? null;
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

/** The wish row, locked for the rest of the transaction. */
export async function lockWish(tx: Executor, id: string): Promise<WishRow> {
  const [row] = await tx.select().from(wish).where(eq(wish.id, id)).for("update");
  if (!row) throw new NotFoundError("No such wish");
  return row;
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
  from_month: r.fromMonth?.slice(0, 7) ?? null,
  notes: r.notes,
});

export async function patchWish(db: Db, id: string, input: WishPatch, today: string): Promise<WishView> {
  return db.transaction(async (tx) => {
    const old = await lockWish(tx, id);
    const before = fieldsOf(old);
    const text = (v: string | null | undefined, prev: string | null) => (v !== undefined ? v || null : prev);
    const after: WishFields = {
      species_id: input.species_id !== undefined ? input.species_id : before.species_id,
      species_text: text(input.species_text, before.species_text),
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
 * The wish became a packet or a plant. Locks the wish, so two at once can't both get it:
 * the second finds it got and fails with 409.
 */
export async function markGot(
  tx: Executor,
  id: string,
  link: { packetId: string } | { plantId: string },
): Promise<void> {
  const row = await lockWish(tx, id);
  if (row.gotAt) throw new ConflictError(WISH_MESSAGES.alreadyGot);
  const isPacket = "packetId" in link;
  const wanted = isPacket ? row.form === "seeds" : row.form !== "seeds";
  if (!wanted) throw invalid(WISH_MESSAGES.formMismatch(row.form as WishForm));
  await tx
    .update(wish)
    .set({
      gotAt: new Date(),
      gotPacketId: isPacket ? link.packetId : null,
      gotPlantId: isPacket ? null : link.plantId,
    })
    .where(eq(wish.id, id));
  await record(tx, {
    action: "wish.got",
    ...(await wishTarget(tx, row)),
    data: isPacket ? { packet_id: link.packetId } : { plant_id: link.plantId },
  });
}

/** Got it, from the app or an assistant: the wish is locked first, then the packet or plant must exist. */
export async function gotWish(
  db: Db,
  id: string,
  got: { packet_id?: string | undefined; plant_id?: string | undefined },
  today: string,
): Promise<WishView> {
  return db.transaction(async (tx) => {
    await lockWish(tx, id);
    if (got.packet_id) {
      const [p] = await tx.select({ id: seedPacket.id }).from(seedPacket).where(eq(seedPacket.id, got.packet_id));
      if (!p) throw invalid("No such packet");
      await markGot(tx, id, { packetId: got.packet_id });
    } else {
      const [p] = await tx.select({ id: plant.id }).from(plant).where(eq(plant.id, got.plant_id!));
      if (!p) throw invalid("No such plant");
      await markGot(tx, id, { plantId: got.plant_id! });
    }
    return getWish(tx, id, today);
  });
}

export async function putBack(db: Db, id: string, today: string): Promise<WishView> {
  return db.transaction(async (tx) => {
    const old = await lockWish(tx, id);
    if (!old.gotAt) throw new ConflictError(WISH_MESSAGES.notGot);
    const [row] = await tx
      .update(wish)
      .set({ gotAt: null, gotPacketId: null, gotPlantId: null })
      .where(eq(wish.id, id))
      .returning();
    await record(tx, { action: "wish.back", ...(await wishTarget(tx, row!)) });
    return toWishView(row!, today);
  });
}
