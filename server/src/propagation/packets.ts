import {
  type BatchView,
  PACKET_MESSAGES,
  type PacketCountKind,
  type PacketInput,
  type PacketPatch,
  type PacketView,
  packetAge,
  packetUsedUp,
  type Species,
} from "@rhizel/shared";
import { and, desc, eq, inArray, max } from "drizzle-orm";
import { inGroupWhen } from "../activity/context.js";
import { changes, record } from "../activity/record.js";
import { aliasPatch, assertAliases } from "../aliases.js";
import { clockNow } from "../clock.js";
import { packetTarget } from "../costs/names.js";
import { dropLinkedLine } from "../costs/purchases.js";
import type { Db, Executor } from "../db/client.js";
import { batchCount, photo, seedBatch, seedPacket, species } from "../db/schema.js";
import { ConflictError, invalid, NotFoundError } from "../errors.js";
import { deleteOwnedPhotos, removePhotoFiles } from "../photos/store.js";
import { loadSpecies } from "../plants/service.js";
import { markGot } from "../wishes/got.js";
import { toBatchViews } from "./batches.js";

export type PacketRow = typeof seedPacket.$inferSelect;

/** Views for packet rows in a fixed number of queries. */
async function toPacketViews(tx: Executor, rows: PacketRow[], today: string): Promise<PacketView[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);
  const speciesIds = [...new Set(rows.map((r) => r.speciesId))];
  const sp = await tx.select().from(species).where(inArray(species.id, speciesIds));
  const speciesById = new Map(sp.map((s) => [s.id, s.data as Species]));
  const batches = await tx
    .select({ id: seedBatch.id, packetId: seedBatch.packetId, sown: seedBatch.sownCount })
    .from(seedBatch)
    .where(inArray(seedBatch.packetId, ids));
  const sprouted = batches.length
    ? await tx
        .select({ id: batchCount.batchId, n: max(batchCount.sprouted) })
        .from(batchCount)
        .where(
          inArray(
            batchCount.batchId,
            batches.map((b) => b.id),
          ),
        )
        .groupBy(batchCount.batchId)
    : [];
  const sproutedById = new Map(sprouted.map((s) => [s.id, s.n ?? 0]));
  const photos = await tx
    .selectDistinctOn([photo.ownerId], { ownerId: photo.ownerId, id: photo.id })
    .from(photo)
    .where(and(eq(photo.ownerType, "packet"), inArray(photo.ownerId, ids)))
    .orderBy(photo.ownerId, desc(photo.takenAt));
  const thumbById = new Map(photos.map((p) => [p.ownerId, `/api/photos/${p.id}/thumb`]));

  return rows.map((r) => {
    const mine = batches.filter((b) => b.packetId === r.id);
    const counted = mine.filter((b) => sproutedById.has(b.id));
    const countedSown = counted.reduce((n, b) => n + b.sown, 0);
    const usedUpAt = r.usedUpAt?.toISOString() ?? null;
    const kind = r.countKind as PacketCountKind;
    const age = packetAge(
      { packed_on: r.packedOn, bought_on: r.boughtOn },
      speciesById.get(r.speciesId)?.seed_life_years,
      today,
    );
    return {
      id: r.id,
      aliases: r.aliases,
      species_id: r.speciesId,
      cultivar: r.cultivar,
      source: r.source,
      notes: r.notes,
      packed_on: r.packedOn,
      bought_on: r.boughtOn,
      count_kind: kind,
      count: r.count,
      used: mine.reduce((n, b) => n + b.sown, 0),
      used_up: packetUsedUp({ count_kind: kind, count: r.count, used_up_at: usedUpAt }),
      used_up_at: usedUpAt,
      germination_rate: countedSown
        ? counted.reduce((n, b) => n + (sproutedById.get(b.id) ?? 0), 0) / countedSown
        : null,
      batches: mine.length,
      counted_batches: counted.length,
      hint: age.hint,
      keeps_until: age.keeps_until,
      photo_thumb: thumbById.get(r.id) ?? null,
      created_at: r.createdAt.toISOString(),
    };
  });
}

const HINT_ORDER = { sow_soon: 0, old: 1 } as const;
const nameOf = (p: PacketView, common: (id: string) => string) => (p.cultivar ?? common(p.species_id)).toLowerCase();

/** In use (design order) by default; with include_used_up, the used-up ones follow, most recent first. */
export async function listPackets(db: Db, q: { include_used_up?: boolean }, today: string): Promise<PacketView[]> {
  const rows = await db.select().from(seedPacket);
  const views = await toPacketViews(db, rows, today);
  const sp = await db.select({ id: species.id, data: species.data }).from(species);
  const commonById = new Map(sp.map((s) => [s.id, (s.data as Species).names.common]));
  const common = (id: string) => commonById.get(id) ?? id;
  const inUse = views
    .filter((p) => !p.used_up)
    .sort((a, b) => {
      const ha = a.hint ? HINT_ORDER[a.hint] : 2;
      const hb = b.hint ? HINT_ORDER[b.hint] : 2;
      if (ha !== hb) return ha - hb;
      const da = a.packed_on ?? a.bought_on;
      const dbb = b.packed_on ?? b.bought_on;
      if (da !== dbb) return da === null ? 1 : dbb === null ? -1 : da < dbb ? -1 : 1;
      return nameOf(a, common).localeCompare(nameOf(b, common));
    });
  if (!q.include_used_up) return inUse;
  // An exact packet that ran out without being marked: its newest batch is when it was used up.
  const newest = await db
    .select({ packetId: seedBatch.packetId, at: max(seedBatch.createdAt) })
    .from(seedBatch)
    .where(
      inArray(
        seedBatch.packetId,
        views.map((v) => v.id),
      ),
    )
    .groupBy(seedBatch.packetId);
  const newestById = new Map(newest.map((n) => [n.packetId!, n.at?.toISOString() ?? ""]));
  const usedUpAt = (p: PacketView) => p.used_up_at ?? newestById.get(p.id) ?? p.created_at;
  const usedUp = views.filter((p) => p.used_up).sort((a, b) => usedUpAt(b).localeCompare(usedUpAt(a)));
  return [...inUse, ...usedUp];
}

export async function getPacketView(
  tx: Executor,
  id: string,
  today: string,
  tz: string,
): Promise<PacketView & { batch_list: BatchView[] }> {
  const [row] = await tx.select().from(seedPacket).where(eq(seedPacket.id, id));
  if (!row) throw new NotFoundError("No such packet");
  const batches = await tx
    .select()
    .from(seedBatch)
    .where(eq(seedBatch.packetId, id))
    .orderBy(desc(seedBatch.sownAt), desc(seedBatch.createdAt));
  return { ...(await toPacketViews(tx, [row], today))[0]!, batch_list: await toBatchViews(tx, batches, tz) };
}

const one = async (tx: Executor, row: PacketRow, today: string) => (await toPacketViews(tx, [row], today))[0]!;

/** With `wish_id`, the wish is marked got in the same transaction and activity group. */
export async function createPacket(db: Db, input: PacketInput, today: string): Promise<PacketView> {
  return inGroupWhen(!!input.wish_id, () =>
    db.transaction(async (tx) => {
      await loadSpecies(tx, input.species_id);
      const [row] = await tx
        .insert(seedPacket)
        .values({
          speciesId: input.species_id,
          cultivar: input.cultivar || null,
          aliases: assertAliases(input.cultivar || null, input.aliases),
          source: input.source || null,
          notes: input.notes || null,
          packedOn: input.packed_on ?? null,
          boughtOn: input.bought_on ?? null,
          countKind: input.count_kind,
          count: input.count_kind === "unknown" ? null : (input.count ?? null),
        })
        .returning();
      await record(tx, {
        action: "packet.create",
        ...(await packetTarget(tx, row!)),
        data: { count_kind: row!.countKind, count: row!.count },
      });
      if (input.wish_id) await markGot(tx, input.wish_id, { packetId: row!.id, speciesId: row!.speciesId });
      return one(tx, row!, today);
    }),
  );
}

/** The packet row, locked for the rest of the transaction (sowing, edits, deletes all go through this). */
export async function lockPacket(tx: Executor, id: string): Promise<PacketRow> {
  const [row] = await tx.select().from(seedPacket).where(eq(seedPacket.id, id)).for("update");
  if (!row) throw new NotFoundError("No such packet");
  return row;
}

const hasBatches = async (tx: Executor, id: string) =>
  (await tx.select({ id: seedBatch.id }).from(seedBatch).where(eq(seedBatch.packetId, id)).limit(1)).length > 0;

export async function patchPacket(db: Db, id: string, input: PacketPatch, today: string): Promise<PacketView> {
  return db.transaction(async (tx) => {
    const old = await lockPacket(tx, id);
    const kind = input.count_kind ?? (old.countKind as PacketCountKind);
    const count = input.count !== undefined ? input.count : input.count_kind === "unknown" ? null : old.count;
    if ((kind === "unknown") !== (count === null)) throw invalid(PACKET_MESSAGES.noCount);
    if (input.species_id && input.species_id !== old.speciesId) {
      await loadSpecies(tx, input.species_id);
      if (await hasBatches(tx, id)) throw new ConflictError(PACKET_MESSAGES.speciesLocked);
    }
    const text = (v: string | null | undefined, prev: string | null) => (v !== undefined ? v || null : prev);
    const after = {
      species_id: input.species_id ?? old.speciesId,
      cultivar: text(input.cultivar, old.cultivar),
      aliases: aliasPatch(old.aliases, input.aliases, text(input.cultivar, old.cultivar)),
      source: text(input.source, old.source),
      notes: text(input.notes, old.notes),
      packed_on: input.packed_on !== undefined ? input.packed_on : old.packedOn,
      bought_on: input.bought_on !== undefined ? input.bought_on : old.boughtOn,
      count_kind: kind,
      count,
    };
    const [row] = await tx
      .update(seedPacket)
      .set({
        speciesId: after.species_id,
        cultivar: after.cultivar,
        aliases: after.aliases,
        source: after.source,
        notes: after.notes,
        packedOn: after.packed_on,
        boughtOn: after.bought_on,
        countKind: after.count_kind,
        count: after.count,
      })
      .where(eq(seedPacket.id, id))
      .returning();
    const before = {
      species_id: old.speciesId,
      cultivar: old.cultivar,
      aliases: old.aliases,
      source: old.source,
      notes: old.notes,
      packed_on: old.packedOn,
      bought_on: old.boughtOn,
      count_kind: old.countKind as PacketCountKind,
      count: old.count,
    };
    const diff = changes(before, after, Object.keys(after) as (keyof typeof after)[]);
    if (diff) await record(tx, { action: "packet.update", ...(await packetTarget(tx, row!)), data: { changes: diff } });
    return one(tx, row!, today);
  });
}

export async function useUpPacket(db: Db, id: string, today: string): Promise<PacketView> {
  return db.transaction(async (tx) => {
    const old = await lockPacket(tx, id);
    if (old.usedUpAt) return one(tx, old, today);
    const [row] = await tx.update(seedPacket).set({ usedUpAt: clockNow() }).where(eq(seedPacket.id, id)).returning();
    await record(tx, { action: "packet.use_up", ...(await packetTarget(tx, row!)), data: { count: row!.count } });
    return one(tx, row!, today);
  });
}

export async function restorePacket(db: Db, id: string, today: string): Promise<PacketView> {
  return db.transaction(async (tx) => {
    const old = await lockPacket(tx, id);
    if (!old.usedUpAt) throw new ConflictError(PACKET_MESSAGES.notMarked);
    const [row] = await tx.update(seedPacket).set({ usedUpAt: null }).where(eq(seedPacket.id, id)).returning();
    await record(tx, { action: "packet.restore", ...(await packetTarget(tx, row!)) });
    return one(tx, row!, today);
  });
}

/** Only a packet nothing was sown from (added by mistake); its photos go with it. */
export async function deletePacket(db: Db, photoDir: string, id: string): Promise<{ deleted: true }> {
  const files = await db.transaction(async (tx) => {
    const row = await lockPacket(tx, id);
    if (await hasBatches(tx, id)) throw new ConflictError(PACKET_MESSAGES.hasBatches);
    const target = await packetTarget(tx, row);
    const files = [
      ...(await deleteOwnedPhotos(tx, "packet", [id])),
      ...(await dropLinkedLine(tx, { type: "packet", id })),
    ];
    await tx.delete(seedPacket).where(eq(seedPacket.id, id));
    await record(tx, { action: "packet.delete", ...target });
    return files;
  });
  await removePhotoFiles(photoDir, files);
  return { deleted: true };
}

/** Takes n seeds from an exact packet (refusing more than is left); other kinds give nothing to take. */
export async function takeSeeds(
  tx: Executor,
  p: PacketRow,
  n: number,
): Promise<{ taken: number; before: number | null; after: number | null }> {
  if (p.countKind !== "exact") return { taken: 0, before: p.count, after: p.count };
  const left = p.count ?? 0;
  if (n > left) throw invalid(PACKET_MESSAGES.onlyLeft(left));
  await tx
    .update(seedPacket)
    .set({ count: left - n })
    .where(eq(seedPacket.id, p.id));
  return { taken: n, before: left, after: left - n };
}

/** Gives n seeds back to an exact packet. */
export async function giveSeeds(
  tx: Executor,
  p: PacketRow,
  n: number,
): Promise<{ before: number | null; after: number | null }> {
  if (p.countKind !== "exact" || n === 0) return { before: p.count, after: p.count };
  const left = p.count ?? 0;
  await tx
    .update(seedPacket)
    .set({ count: left + n })
    .where(eq(seedPacket.id, p.id));
  return { before: left, after: left + n };
}

export const isUsedUp = (p: PacketRow) =>
  packetUsedUp({ count_kind: p.countKind as PacketCountKind, count: p.count, used_up_at: p.usedUpAt });
