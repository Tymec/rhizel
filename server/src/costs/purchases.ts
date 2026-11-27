import {
  containerWord,
  type LineView,
  type LinkType,
  lineKind,
  type PriceInput,
  type ProductRole,
  type ProductUnit,
  type PurchaseInput,
  type PurchaseLineInput,
  type PurchaseLinePatch,
  type PurchaseListItem,
  type PurchasePatch,
  type PurchaseView,
  type ShareTarget,
  type Species,
  SplitError,
  type SplitMode,
  splitShares,
} from "@rhizel/shared";
import { and, asc, desc, eq, gte, inArray, lte, ne, sql } from "drizzle-orm";
import { record } from "../activity/record.js";
import type { Db, Executor } from "../db/client.js";
import {
  activity,
  equipment,
  location,
  photo,
  plant,
  product,
  productContainer,
  purchase,
  purchaseLine,
  purchaseShare,
  seedBatch,
  seedPacket,
  species,
  system,
  vessel,
} from "../db/schema.js";
import { ConflictError, invalid, isUniqueViolation, NotFoundError } from "../errors.js";
import { deleteOwnedPhotos, removePhotoFiles } from "../photos/store.js";
import { DELETED, packetLabel, packetTarget, targetRooms, useTargetNames } from "./names.js";

type PurchaseRow = typeof purchase.$inferSelect;
type LineRow = typeof purchaseLine.$inferSelect;
export type PriceLink = { type: "packet" | "equipment" | "plant"; id: string };

const UNIQUE_LINK = "purchase_line_link_unique";
const ONE_PER_THING: Record<string, string> = {
  packet: "That packet already has a price",
  equipment: "That equipment already has a price",
  plant: "That plant already has a price",
};

/** Refused when a line's bottles (bags, packs) are open: their price lives on the product page. */
const openedMessage = (p: { productRole: string; unit: string } | undefined) => {
  const word = p ? containerWord(p.productRole as ProductRole, p.unit as ProductUnit) : "bottle";
  return `${word[0]!.toUpperCase()}${word.slice(1)}s from this line are already open; change their price on the product page first`;
};

/** A purchase can't be bought in the future: the lists end today. */
function notAfter(day: string | undefined, today: string) {
  if (day !== undefined && day > today) throw invalid("The day can't be after today");
}

const splitMessage = (e: SplitError) =>
  e.kind === "percent"
    ? "Percentages have to add up to 100"
    : e.kind === "amounts"
      ? "The amounts have to add up to the line"
      : "Give at least one share above 0";

/** What a purchase is called in the activity log: its shop, else its first line. */
export async function purchaseTarget(tx: Executor, id: string) {
  const [p] = await tx.select().from(purchase).where(eq(purchase.id, id));
  if (!p) throw new NotFoundError("No such purchase");
  return labelled(tx, p);
}

async function labelled(tx: Executor, p: PurchaseRow) {
  let label = p.shop;
  if (!label) {
    const [first] = await tx
      .select({ what: purchaseLine.what })
      .from(purchaseLine)
      .where(eq(purchaseLine.purchaseId, p.id))
      .orderBy(asc(purchaseLine.position))
      .limit(1);
    label = first?.what ?? "Purchase";
  }
  return { target: { type: "purchase", id: p.id, label } };
}

// ------------------------------------------------------------------------------------------------ views

async function linkNames(tx: Executor, lines: LineRow[]): Promise<(type: string, id: string) => string> {
  const names = new Map<string, string>();
  const ids = (type: string) => [...new Set(lines.filter((l) => l.linkType === type).map((l) => l.linkId!))];
  const plain = async (type: string, table: typeof product | typeof equipment | typeof plant) => {
    const list = ids(type);
    if (!list.length) return;
    for (const r of await tx.select({ id: table.id, name: table.name }).from(table).where(inArray(table.id, list)))
      names.set(`${type}:${r.id}`, r.name);
  };
  const packets = async () => {
    const list = ids("packet");
    if (!list.length) return;
    const rows = await tx.select().from(seedPacket).where(inArray(seedPacket.id, list));
    const spIds = [...new Set(rows.map((r) => r.speciesId))];
    const sp = spIds.length
      ? await tx.select({ id: species.id, data: species.data }).from(species).where(inArray(species.id, spIds))
      : [];
    const common = new Map(sp.map((x) => [x.id, (x.data as Species).names.common]));
    for (const r of rows) names.set(`packet:${r.id}`, packetLabel(r.cultivar, common.get(r.speciesId) ?? r.speciesId));
  };
  await Promise.all([plain("product", product), plain("equipment", equipment), plain("plant", plant), packets()]);
  return (type, id) => names.get(`${type}:${id}`) ?? DELETED;
}

async function views(tx: Executor, rows: PurchaseRow[]): Promise<PurchaseView[]> {
  if (!rows.length) return [];
  const lines = await tx
    .select()
    .from(purchaseLine)
    .where(
      inArray(
        purchaseLine.purchaseId,
        rows.map((r) => r.id),
      ),
    )
    .orderBy(asc(purchaseLine.position));
  const shares = lines.length
    ? await tx
        .select()
        .from(purchaseShare)
        .where(
          inArray(
            purchaseShare.lineId,
            lines.map((l) => l.id),
          ),
        )
    : [];
  const receipts = await tx
    .select({ id: photo.id, ownerId: photo.ownerId })
    .from(photo)
    .where(
      and(
        eq(photo.ownerType, "purchase"),
        inArray(
          photo.ownerId,
          rows.map((r) => r.id),
        ),
      ),
    )
    .orderBy(asc(photo.takenAt), asc(photo.createdAt));
  const nameOfLink = await linkNames(tx, lines);
  const targets = shares.map((s) => ({ targetType: s.targetType, targetId: s.targetId }));
  const [nameOfTarget, roomOfTarget] = await Promise.all([useTargetNames(tx, targets), targetRooms(tx, targets)]);
  const roomIds = [...new Set(shares.filter((s) => s.targetType === "room").map((s) => s.targetId))];
  const rooms = new Map(
    roomIds.length
      ? (
          await tx.select({ id: location.id, name: location.name }).from(location).where(inArray(location.id, roomIds))
        ).map((r) => [r.id, r.name] as const)
      : [],
  );
  const targetName = (type: string, id: string) =>
    (type === "room" ? rooms.get(id) : nameOfTarget(type, id)) || DELETED;
  const lineView = (l: LineRow): LineView => {
    const mine = shares.filter((s) => s.lineId === l.id);
    return {
      id: l.id,
      what: l.what,
      amount_minor: l.amountMinor,
      quantity: l.quantity,
      link: l.linkType
        ? { type: l.linkType as LinkType, id: l.linkId!, name: nameOfLink(l.linkType, l.linkId!) }
        : null,
      split: l.splitMode
        ? {
            mode: l.splitMode as SplitMode,
            targets: mine
              .map((s) => ({
                type: s.targetType as ShareTarget,
                id: s.targetId,
                name: targetName(s.targetType, s.targetId),
                room: s.targetType === "room" ? null : roomOfTarget(s.targetType, s.targetId),
                typed: s.typed,
                share_minor: s.shareMinor,
              }))
              .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id)),
          }
        : null,
      kind: lineKind((l.linkType as LinkType | null) ?? null),
    };
  };
  return rows.map((p) => {
    const mine = lines.filter((l) => l.purchaseId === p.id).map(lineView);
    return {
      id: p.id,
      bought_on: p.boughtOn,
      shop: p.shop,
      note: p.note,
      total_minor: mine.reduce((a, l) => a + l.amount_minor, 0),
      receipts: receipts.filter((r) => r.ownerId === p.id).map((r) => ({ id: r.id })),
      lines: mine,
    };
  });
}

const summaryOf = (whats: string[]) => {
  const shown = whats.slice(0, 3).join(", ");
  return whats.length > 3 ? `${shown} +${whats.length - 3} more` : shown;
};

export async function listPurchases(db: Db, q: { from: string | null; to: string }): Promise<PurchaseListItem[]> {
  const rows = await db
    .select()
    .from(purchase)
    .where(and(lte(purchase.boughtOn, q.to), q.from ? gte(purchase.boughtOn, q.from) : undefined))
    .orderBy(desc(purchase.boughtOn), desc(purchase.createdAt));
  if (!rows.length) return [];
  const full = await views(db, rows);
  return full.map((v) => {
    const names: string[] = [];
    const add = (n: string) => !names.includes(n) && names.push(n);
    const count = (kind: LineView["kind"]) => v.lines.filter((l) => l.kind === kind && !l.split).length;
    for (const l of v.lines) {
      for (const t of l.split?.targets ?? []) add(t.name);
      if (l.link?.type === "plant") add(l.link.name);
    }
    return {
      id: v.id,
      bought_on: v.bought_on,
      shop: v.shop,
      total_minor: v.total_minor,
      lines: v.lines.length,
      summary: summaryOf(v.lines.map((l) => l.what)),
      has_receipt: v.receipts.length > 0,
      where: {
        names,
        packets: v.lines.filter((l) => l.link?.type === "packet").length,
        shelf: count("shelf"),
        equipment: count("equipment"),
        general: count("other"),
      },
    };
  });
}

export async function getPurchase(db: Db | Executor, id: string): Promise<PurchaseView> {
  const [row] = await db.select().from(purchase).where(eq(purchase.id, id));
  if (!row) throw new NotFoundError("No such purchase");
  return (await views(db, [row]))[0]!;
}

// ------------------------------------------------------------------------------------------------ writes

/** The thing a line points at, or a 400 naming it. */
async function checkLink(tx: Executor, link: { type: LinkType; id: string }) {
  const none = (what: string) => invalid(`That ${what} doesn't exist`);
  switch (link.type) {
    case "packet": {
      const [r] = await tx.select().from(seedPacket).where(eq(seedPacket.id, link.id));
      if (!r) throw none("packet");
      return { name: (await packetTarget(tx, r)).target.label, date: r.boughtOn };
    }
    case "product": {
      const [r] = await tx.select().from(product).where(eq(product.id, link.id));
      if (!r) throw none("product");
      if (r.archivedAt) throw invalid("That product is archived");
      return { name: r.name, date: null };
    }
    case "equipment": {
      const [r] = await tx.select().from(equipment).where(eq(equipment.id, link.id));
      if (!r) throw none("equipment");
      return { name: r.name, date: r.inUseSince };
    }
    case "plant": {
      const [r] = await tx.select().from(plant).where(eq(plant.id, link.id));
      if (!r) throw none("plant");
      return { name: r.name, date: r.acquiredAt };
    }
  }
}

/** Split targets only have to exist (a past plant may have ended). */
async function checkTarget(tx: Executor, type: ShareTarget, id: string) {
  const table = { plant, system, vessel, room: location, batch: seedBatch }[type];
  const [r] = await tx.select({ id: table.id }).from(table).where(eq(table.id, id));
  if (!r) throw invalid(`That ${type} doesn't exist`);
}

/** `known`: targets the line already had; only new ones must exist (an old one may have been deleted since). */
async function writeShares(tx: Executor, lineId: string, line: PurchaseLineInput, known = new Set<string>()) {
  await tx.delete(purchaseShare).where(eq(purchaseShare.lineId, lineId));
  if (!line.split) return;
  const { mode, targets } = line.split;
  const keys = new Set(targets.map((t) => `${t.type}:${t.id}`));
  if (keys.size !== targets.length) throw invalid("A split names each target once");
  for (const t of targets) if (!known.has(`${t.type}:${t.id}`)) await checkTarget(tx, t.type, t.id);
  let shares: number[];
  try {
    shares = splitShares(
      line.amount_minor,
      mode,
      targets.map((t) => t.typed ?? 0),
    );
  } catch (e) {
    if (e instanceof SplitError) throw invalid(splitMessage(e));
    throw e;
  }
  await tx.insert(purchaseShare).values(
    targets.map((t, i) => ({
      lineId,
      targetType: t.type,
      targetId: t.id,
      typed: mode === "even" ? null : (t.typed ?? 0),
      shareMinor: shares[i]!,
    })),
  );
}

/** A second line on a packet, equipment or plant is a 409 (those have one price). */
async function checkFree(tx: Executor, link: { type: LinkType; id: string }, own: string | undefined) {
  if (link.type === "product") return;
  const [taken] = await tx
    .select({ id: purchaseLine.id })
    .from(purchaseLine)
    .where(
      and(
        eq(purchaseLine.linkType, link.type),
        eq(purchaseLine.linkId, link.id),
        own ? ne(purchaseLine.id, own) : undefined,
      ),
    );
  if (taken) throw new ConflictError(ONE_PER_THING[link.type]!);
}

async function insertLine(tx: Executor, purchaseId: string, position: number, line: PurchaseLineInput) {
  if (line.link) await checkLink(tx, line.link);
  const [row] = await tx
    .insert(purchaseLine)
    .values({
      purchaseId,
      position,
      what: line.what,
      amountMinor: line.amount_minor,
      quantity: line.quantity ?? 1,
      linkType: line.link?.type ?? null,
      linkId: line.link?.id ?? null,
      splitMode: line.split?.mode ?? null,
    })
    .returning();
  await writeShares(tx, row!.id, line);
  return row!;
}

/** Inside a transaction; rejects a packet/equipment/plant that already has a line. */
async function insertPurchase(tx: Executor, input: PurchaseInput): Promise<PurchaseRow> {
  const seen = new Set<string>();
  for (const l of input.lines) {
    if (!l.link || l.link.type === "product") continue;
    const key = `${l.link.type}:${l.link.id}`;
    if (seen.has(key)) throw new ConflictError(ONE_PER_THING[l.link.type]!);
    seen.add(key);
    await checkLink(tx, l.link);
    await checkFree(tx, l.link, undefined);
  }
  try {
    const [row] = await tx
      .insert(purchase)
      .values({ boughtOn: input.bought_on, shop: input.shop || null, note: input.note || null })
      .returning();
    let position = 0;
    for (const l of input.lines) await insertLine(tx, row!.id, position++, l);
    return row!;
  } catch (err) {
    if (isUniqueViolation(err, UNIQUE_LINK)) throw new ConflictError("Something in this purchase already has a price");
    throw err;
  }
}

export async function createPurchase(db: Db, input: PurchaseInput, today: string): Promise<PurchaseView> {
  notAfter(input.bought_on, today);
  return db.transaction(async (tx) => {
    const row = await insertPurchase(tx, input);
    const view = (await views(tx, [row]))[0]!;
    await record(tx, {
      action: "purchase.create",
      ...(await labelled(tx, row)),
      data: { bought_on: row.boughtOn, total_minor: view.total_minor, lines: view.lines.length },
    });
    return view;
  });
}

/** Makes a one-line purchase for a container opened with a price (no activity entry of its own). */
export async function createLinePurchase(
  tx: Executor,
  p: { boughtOn: string; shop?: string; what: string; amountMinor: number; link: { type: LinkType; id: string } },
): Promise<{ purchase: PurchaseRow; line: LineRow }> {
  const row = await insertPurchase(tx, {
    bought_on: p.boughtOn,
    ...(p.shop && { shop: p.shop }),
    lines: [{ what: p.what, amount_minor: p.amountMinor, quantity: 1, link: p.link }],
  });
  const [line] = await tx.select().from(purchaseLine).where(eq(purchaseLine.purchaseId, row.id));
  await record(tx, {
    action: "purchase.create",
    ...(await labelled(tx, row)),
    data: { bought_on: row.boughtOn, total_minor: p.amountMinor, lines: 1 },
  });
  return { purchase: row, line: line! };
}

/** A kept line's patch over what it has now (fields left out stay); a new line as given. */
function mergeLine(l: PurchaseLinePatch, old: LineView | undefined): PurchaseLineInput {
  if (!old) return { ...l, what: l.what!, amount_minor: l.amount_minor!, quantity: l.quantity ?? 1 };
  const merged: PurchaseLineInput = {
    id: old.id,
    what: l.what ?? old.what,
    amount_minor: l.amount_minor ?? old.amount_minor,
    quantity: l.quantity ?? old.quantity,
    link: l.link !== undefined ? l.link : old.link ? { type: old.link.type, id: old.link.id } : null,
    split:
      l.split !== undefined
        ? l.split
        : old.split
          ? {
              mode: old.split.mode,
              targets: old.split.targets.map((t) => ({
                type: t.type,
                id: t.id,
                ...(t.typed !== null && { typed: t.typed }),
              })),
            }
          : null,
  };
  if (merged.link && merged.split) throw invalid("A line is either linked or split, not both");
  return merged;
}

export async function patchPurchase(db: Db, id: string, input: PurchasePatch, today: string): Promise<PurchaseView> {
  notAfter(input.bought_on, today);
  return db.transaction(async (tx) => {
    const [old] = await tx.select().from(purchase).where(eq(purchase.id, id)).for("update");
    if (!old) throw new NotFoundError("No such purchase");
    const before = (await views(tx, [old]))[0]!;
    const [row] = await tx
      .update(purchase)
      .set({
        boughtOn: input.bought_on ?? old.boughtOn,
        shop: input.shop !== undefined ? input.shop || null : old.shop,
        note: input.note !== undefined ? input.note || null : old.note,
      })
      .where(eq(purchase.id, id))
      .returning();
    if (input.lines) {
      const have = new Map(before.lines.map((l) => [l.id, l]));
      const keep = new Set<string>();
      for (const l of input.lines) {
        if (!l.id) continue;
        if (!have.has(l.id)) throw invalid("That line isn't in this purchase");
        if (keep.has(l.id)) throw invalid("A line is listed twice");
        keep.add(l.id);
      }
      const lines = input.lines.map((l) => mergeLine(l, l.id ? have.get(l.id) : undefined));
      // Bottles opened from a line keep its price history: the line can't go, nor its product or quantity move.
      const opened = new Map<string, number>();
      if (before.lines.length) {
        const counts = await tx
          .select({ lineId: productContainer.purchaseLineId, n: sql<number>`count(*)::int` })
          .from(productContainer)
          .where(
            inArray(
              productContainer.purchaseLineId,
              before.lines.map((l) => l.id),
            ),
          )
          .groupBy(productContainer.purchaseLineId);
        for (const c of counts) if (c.lineId) opened.set(c.lineId, c.n);
      }
      const sameLink = (l: PurchaseLineInput) => {
        const was = l.id ? have.get(l.id) : undefined;
        return !!was && was.link?.type === l.link?.type && was.link?.id === l.link?.id;
      };
      const dropped = before.lines.filter((l) => !keep.has(l.id));
      const kept = lines.filter((l): l is PurchaseLineInput & { id: string } => !!l.id);
      const blocked = [
        ...dropped.filter((l) => (opened.get(l.id) ?? 0) > 0),
        ...kept
          .filter((l) => {
            const n = opened.get(l.id) ?? 0;
            return n > 0 && (!sameLink(l) || (l.quantity ?? 1) < n);
          })
          .map((l) => have.get(l.id)!),
      ];
      if (blocked.length) {
        const productId = blocked[0]!.link?.type === "product" ? blocked[0]!.link.id : undefined;
        const [p] = productId
          ? await tx
              .select({ productRole: product.productRole, unit: product.unit })
              .from(product)
              .where(eq(product.id, productId))
          : [];
        throw new ConflictError(openedMessage(p));
      }
      // Dropped lines first, then the rest in order.
      if (dropped.length)
        await tx.delete(purchaseLine).where(
          inArray(
            purchaseLine.id,
            dropped.map((l) => l.id),
          ),
        );
      // Free the links of kept lines that change, so a link can move or swap between lines.
      const moving = kept.filter((l) => !sameLink(l)).map((l) => l.id);
      if (moving.length)
        await tx.update(purchaseLine).set({ linkType: null, linkId: null }).where(inArray(purchaseLine.id, moving));
      const seen = new Set<string>();
      for (const l of lines) {
        if (!l.link || l.link.type === "product") continue;
        const key = `${l.link.type}:${l.link.id}`;
        if (seen.has(key)) throw new ConflictError(ONE_PER_THING[l.link.type]!);
        seen.add(key);
        await checkFree(tx, l.link, l.id);
      }
      try {
        let position = 0;
        for (const l of lines) {
          if (!l.id) {
            await insertLine(tx, id, position++, l);
            continue;
          }
          if (l.link && !sameLink(l)) await checkLink(tx, l.link);
          await tx
            .update(purchaseLine)
            .set({
              position: position++,
              what: l.what,
              amountMinor: l.amount_minor,
              quantity: l.quantity ?? 1,
              linkType: l.link?.type ?? null,
              linkId: l.link?.id ?? null,
              splitMode: l.split?.mode ?? null,
            })
            .where(eq(purchaseLine.id, l.id));
          const known = new Set((have.get(l.id)?.split?.targets ?? []).map((t) => `${t.type}:${t.id}`));
          await writeShares(tx, l.id, l, known);
        }
      } catch (err) {
        if (isUniqueViolation(err, UNIQUE_LINK))
          throw new ConflictError("Something in this purchase already has a price");
        throw err;
      }
    }
    const after = (await views(tx, [row!]))[0]!;
    const changed: Record<string, [unknown, unknown]> = {};
    if (before.bought_on !== after.bought_on) changed.bought_on = [before.bought_on, after.bought_on];
    if (before.shop !== after.shop) changed.shop = [before.shop, after.shop];
    if (before.note !== after.note) changed.note = [before.note, after.note];
    if (before.total_minor !== after.total_minor) changed.total_minor = [before.total_minor, after.total_minor];
    if (before.lines.length !== after.lines.length) changed.lines = [before.lines.length, after.lines.length];
    if (input.lines && JSON.stringify(before.lines) !== JSON.stringify(after.lines))
      changed.lines_edited = [false, true];
    if (Object.keys(changed).length)
      await record(tx, { action: "purchase.update", ...(await labelled(tx, row!)), data: { changes: changed } });
    return after;
  });
}

/** Deletes the purchase's rows and receipts rows; the caller removes the returned files after commit. */
async function dropPurchase(tx: Executor, p: PurchaseRow): Promise<string[]> {
  const target = await labelled(tx, p);
  const files = await deleteOwnedPhotos(tx, "purchase", [p.id]);
  await tx.delete(purchase).where(eq(purchase.id, p.id));
  await record(tx, { action: "purchase.delete", ...target, data: { bought_on: p.boughtOn } });
  return files;
}

export async function deletePurchase(db: Db, photoDir: string, id: string): Promise<{ deleted: true }> {
  const files = await db.transaction(async (tx) => {
    const [row] = await tx.select().from(purchase).where(eq(purchase.id, id)).for("update");
    if (!row) throw new NotFoundError("No such purchase");
    return dropPurchase(tx, row);
  });
  await removePhotoFiles(photoDir, files);
  return { deleted: true };
}

/**
 * A container's price purchase made by the app (a typed price when opening a bottle, adding a product or changing
 * its price: the product's activity entry names it as `typed_line`), still as the app made it: one line, quantity
 * 1, for this product, no shop, note or receipt, and no other container on it. A grower's own receipt never
 * matches. Returns its line and purchase, else null.
 */
export async function autoPricePurchase(
  tx: Executor,
  lineId: string | null,
  productId: string,
  containerId: string,
): Promise<{ line: LineRow; purchase: PurchaseRow } | null> {
  if (!lineId) return null;
  const [line] = await tx.select().from(purchaseLine).where(eq(purchaseLine.id, lineId));
  if (line?.linkType !== "product" || line.linkId !== productId || line.quantity !== 1) return null;
  const [p] = await tx.select().from(purchase).where(eq(purchase.id, line.purchaseId)).for("update");
  if (!p || p.shop || p.note) return null;
  const [lines, receipts, containers] = await Promise.all([
    tx.select({ id: purchaseLine.id }).from(purchaseLine).where(eq(purchaseLine.purchaseId, p.id)),
    tx
      .select({ id: photo.id })
      .from(photo)
      .where(and(eq(photo.ownerType, "purchase"), eq(photo.ownerId, p.id))),
    tx
      .select({ id: productContainer.id })
      .from(productContainer)
      .where(and(eq(productContainer.purchaseLineId, lineId), ne(productContainer.id, containerId))),
  ]);
  if (lines.length !== 1 || receipts.length > 0 || containers.length > 0) return null;
  const [typed] = await tx
    .select({ id: activity.id })
    .from(activity)
    .where(
      and(
        eq(activity.targetType, "product"),
        eq(activity.targetId, productId),
        sql`${activity.data}->>'typed_line' = ${lineId}`,
      ),
    )
    .limit(1);
  return typed ? { line, purchase: p } : null;
}

/** A typed price changed again: the app's own purchase takes the new amount (its day stays). */
export async function repriceAutoPurchase(
  tx: Executor,
  auto: { line: LineRow; purchase: PurchaseRow },
  amountMinor: number,
): Promise<void> {
  if (auto.line.amountMinor === amountMinor) return;
  await tx.update(purchaseLine).set({ amountMinor }).where(eq(purchaseLine.id, auto.line.id));
  await record(tx, {
    action: "purchase.update",
    ...(await labelled(tx, auto.purchase)),
    data: { changes: { total_minor: [auto.line.amountMinor, amountMinor] } },
  });
}

/** The app's own price purchase is no longer wanted (no price, or another line): it goes. */
export async function dropAutoPurchase(tx: Executor, auto: { purchase: PurchaseRow }): Promise<void> {
  await dropPurchase(tx, auto.purchase);
}

/** A general line taken by a new product: the purchase's log says its link moved. */
export async function recordLinkedToProduct(tx: Executor, line: LineRow, productId: string): Promise<void> {
  const [p] = await tx.select().from(purchase).where(eq(purchase.id, line.purchaseId));
  if (!p) return;
  await record(tx, {
    action: "purchase.update",
    ...(await labelled(tx, p)),
    data: { changes: { link: [null, { type: "product", id: productId }] }, line: line.what },
  });
}

/**
 * Deleting a packet, equipment or plant deletes its price line; a purchase left with no lines goes too, with its
 * receipts. Returns the receipt files for the caller to remove after commit.
 */
export async function dropLinkedLine(tx: Executor, link: PriceLink): Promise<string[]> {
  const lines = await tx
    .select()
    .from(purchaseLine)
    .where(and(eq(purchaseLine.linkType, link.type), eq(purchaseLine.linkId, link.id)))
    .for("update");
  const files: string[] = [];
  for (const l of lines) files.push(...(await dropLine(tx, l)));
  return files;
}

async function dropLine(tx: Executor, line: LineRow): Promise<string[]> {
  const [p] = await tx.select().from(purchase).where(eq(purchase.id, line.purchaseId)).for("update");
  await tx.delete(purchaseLine).where(eq(purchaseLine.id, line.id));
  if (!p) return [];
  const left = await tx.select({ id: purchaseLine.id }).from(purchaseLine).where(eq(purchaseLine.purchaseId, p.id));
  if (left.length) {
    await record(tx, {
      action: "purchase.update",
      ...(await labelled(tx, p)),
      data: { changes: { lines: [left.length + 1, left.length] }, removed: line.what },
    });
    return [];
  }
  return dropPurchase(tx, p);
}

// ------------------------------------------------------------------------------------------------ prices

export async function priceOf(
  tx: Executor,
  link: PriceLink,
): Promise<{ amount_minor: number; purchase_id: string; bought_on: string } | null> {
  const [r] = await tx
    .select({ amount: purchaseLine.amountMinor, purchaseId: purchase.id, boughtOn: purchase.boughtOn })
    .from(purchaseLine)
    .innerJoin(purchase, eq(purchase.id, purchaseLine.purchaseId))
    .where(and(eq(purchaseLine.linkType, link.type), eq(purchaseLine.linkId, link.id)));
  return r ? { amount_minor: r.amount, purchase_id: r.purchaseId, bought_on: r.boughtOn } : null;
}

export const PRICE_ON_RECEIPT =
  "This price is on a purchase with other lines: change its day or shop on the purchase, not here.";

/**
 * The one price of a packet, equipment or plant: sets it, edits it, or (null) removes it. A new day or shop for a
 * price that shares its purchase with other lines is a 409 (it would move them too).
 */
export async function setPrice(
  db: Db,
  link: PriceLink,
  input: PriceInput,
  today: string,
  photoDir: string,
): Promise<{ line: LineView | null }> {
  notAfter(input.bought_on, today);
  const out = await db.transaction(async (tx) => {
    const thing = await checkLink(tx, link);
    const [old] = await tx
      .select()
      .from(purchaseLine)
      .where(and(eq(purchaseLine.linkType, link.type), eq(purchaseLine.linkId, link.id)))
      .for("update");
    if (input.amount_minor === null) {
      return { files: old ? await dropLine(tx, old) : [], line: null as LineView | null };
    }
    let purchaseId: string;
    if (old) {
      const [p] = await tx.select().from(purchase).where(eq(purchase.id, old.purchaseId)).for("update");
      purchaseId = p!.id;
      const changes: Record<string, [unknown, unknown]> = {};
      if (old.amountMinor !== input.amount_minor) {
        await tx.update(purchaseLine).set({ amountMinor: input.amount_minor }).where(eq(purchaseLine.id, old.id));
        changes[`${link.type}_price`] = [old.amountMinor, input.amount_minor];
      }
      const shop = input.shop !== undefined ? input.shop || null : p!.shop;
      if (input.bought_on && input.bought_on !== p!.boughtOn) changes.bought_on = [p!.boughtOn, input.bought_on];
      if (shop !== p!.shop) changes.shop = [p!.shop, shop];
      if (changes.bought_on || changes.shop) {
        // The day and shop belong to the whole receipt: one price can't move its other lines.
        const [{ n } = { n: 0 }] = await tx
          .select({ n: sql<number>`count(*)::int` })
          .from(purchaseLine)
          .where(eq(purchaseLine.purchaseId, p!.id));
        if (n > 1) throw new ConflictError(PRICE_ON_RECEIPT);
        await tx
          .update(purchase)
          .set({ boughtOn: input.bought_on ?? p!.boughtOn, shop })
          .where(eq(purchase.id, p!.id));
      }
      if (Object.keys(changes).length) {
        const [fresh] = await tx.select().from(purchase).where(eq(purchase.id, p!.id));
        await record(tx, { action: "purchase.update", ...(await labelled(tx, fresh!)), data: { changes } });
      }
    } else {
      const row = await insertPurchase(tx, {
        bought_on: input.bought_on ?? thing.date ?? today,
        ...(input.shop && { shop: input.shop }),
        lines: [{ what: thing.name, amount_minor: input.amount_minor, quantity: 1, link }],
      });
      purchaseId = row.id;
      await record(tx, {
        action: "purchase.create",
        ...(await labelled(tx, row)),
        data: { bought_on: row.boughtOn, total_minor: input.amount_minor, lines: 1 },
      });
    }
    const view = await getPurchase(tx, purchaseId);
    return { files: [] as string[], line: view.lines.find((l) => l.link?.id === link.id) ?? null };
  });
  if (out.files.length) await removePhotoFiles(photoDir, out.files);
  return { line: out.line };
}

// ------------------------------------------------------------------------------------------------ unopened

export type UnopenedLine = {
  line_id: string;
  purchase_id: string;
  bought_on: string;
  shop: string | null;
  unit_minor: number;
  left: number;
};

/** Lines for this product with containers still to open (quantity minus containers on it), oldest first. */
export async function unopenedLines(db: Db | Executor, productId: string): Promise<UnopenedLine[]> {
  const rows = await db
    .select({
      lineId: purchaseLine.id,
      purchaseId: purchase.id,
      boughtOn: purchase.boughtOn,
      shop: purchase.shop,
      amount: purchaseLine.amountMinor,
      quantity: purchaseLine.quantity,
      opened: sql<number>`(select count(*) from ${productContainer} where ${productContainer.purchaseLineId} = ${purchaseLine.id})::int`,
    })
    .from(purchaseLine)
    .innerJoin(purchase, eq(purchase.id, purchaseLine.purchaseId))
    .where(and(eq(purchaseLine.linkType, "product"), eq(purchaseLine.linkId, productId)))
    .orderBy(asc(purchase.boughtOn), asc(purchase.createdAt), asc(purchaseLine.position));
  return rows
    .map((r) => ({
      line_id: r.lineId,
      purchase_id: r.purchaseId,
      bought_on: r.boughtOn,
      shop: r.shop,
      unit_minor: Math.round(r.amount / r.quantity),
      left: r.quantity - r.opened,
    }))
    .filter((r) => r.left > 0);
}
