import {
  type CareKind,
  type ContainerPrice,
  type ContainerPriceInput,
  type ContainerView,
  containerWord,
  PRODUCT_MESSAGES,
  PRODUCT_ROLES,
  type ProductContainerInput,
  type ProductDetail,
  type ProductInput,
  type ProductPatch,
  type ProductRole,
  type ProductUnit,
  type ProductView,
  percentLeft,
  roundLeft,
  type SpeciesStage,
  smallUnit,
  todayIn,
  toSmall,
  type UseContext,
  type UseTarget,
  type UseView,
} from "@rhizel/shared";
import { and, desc, eq, gte, inArray, sql } from "drizzle-orm";
import { changes, record } from "../activity/record.js";
import { aliasPatch, assertAliases } from "../aliases.js";
import { clockNow } from "../clock.js";
import { defaultTimezone } from "../config.js";
import { useTargetNames } from "../costs/names.js";
import {
  autoPricePurchase,
  createLinePurchase,
  dropAutoPurchase,
  recordLinkedToProduct,
  repriceAutoPurchase,
  unopenedLines,
} from "../costs/purchases.js";
import type { Db, Executor } from "../db/client.js";
import { maintenance, product, productContainer, productUse, purchase, purchaseLine } from "../db/schema.js";
import { ConflictError, HttpError, NotFoundError } from "../errors.js";
import { deleteOwnedPhotos, removePhotoFiles } from "../photos/store.js";
import { timezoneFor } from "../settings/service.js";

type ProductRow = typeof product.$inferSelect;
type ContainerRow = typeof productContainer.$inferSelect;

const target = (row: { id: string; name: string }) => ({ target: { type: "product", id: row.id, label: row.name } });

/** The container in use on `day`: the latest opened on or before it, else the earliest. Rows in any order. */
function pickOpen<T extends { openedOn: string; createdAt: Date }>(rows: T[], day: string): T | undefined {
  const byDay = [...rows].sort(
    (a, b) => a.openedOn.localeCompare(b.openedOn) || a.createdAt.getTime() - b.createdAt.getTime(),
  );
  return [...byDay].reverse().find((c) => c.openedOn <= day) ?? byDay[0];
}

export async function openContainerAt(tx: Executor, productId: string, day: string): Promise<ContainerRow> {
  const rows = await tx.select().from(productContainer).where(eq(productContainer.productId, productId));
  const open = pickOpen(rows, day);
  if (!open) throw new NotFoundError(PRODUCT_MESSAGES.noProduct);
  return open;
}

/** Containers' prices: their line's share (amount / quantity), when the line is for that very product. */
async function containerPrices(tx: Executor, rows: ContainerRow[]): Promise<Map<string, ContainerPrice>> {
  const lineIds = [...new Set(rows.flatMap((c) => (c.purchaseLineId ? [c.purchaseLineId] : [])))];
  if (lineIds.length === 0) return new Map();
  const lines = await tx
    .select({
      id: purchaseLine.id,
      amount: purchaseLine.amountMinor,
      quantity: purchaseLine.quantity,
      linkType: purchaseLine.linkType,
      linkId: purchaseLine.linkId,
      purchaseId: purchase.id,
      boughtOn: purchase.boughtOn,
      shop: purchase.shop,
    })
    .from(purchaseLine)
    .innerJoin(purchase, eq(purchase.id, purchaseLine.purchaseId))
    .where(inArray(purchaseLine.id, lineIds));
  const byId = new Map(lines.map((l) => [l.id, l]));
  const out = new Map<string, ContainerPrice>();
  for (const c of rows) {
    const l = c.purchaseLineId ? byId.get(c.purchaseLineId) : undefined;
    if (l?.linkType !== "product" || l.linkId !== c.productId) continue;
    out.set(c.id, {
      line_id: l.id,
      purchase_id: l.purchaseId,
      bought_on: l.boughtOn,
      shop: l.shop,
      unit_minor: Math.round(l.amount / l.quantity),
    });
  }
  return out;
}

const containerView = (c: ContainerRow, prices: Map<string, ContainerPrice>): ContainerView => ({
  id: c.id,
  size: c.size,
  opened_on: c.openedOn,
  price: prices.get(c.id) ?? null,
});

/**
 * Views for product rows in a fixed number of queries (containers, then use sums). A product with no container (only
 * damaged data has one) shows no container and no amount left instead of failing the whole list.
 */
async function productViews(tx: Executor, rows: ProductRow[], today: string): Promise<ProductView[]> {
  if (rows.length === 0) return [];
  const containers = await tx
    .select()
    .from(productContainer)
    .where(
      inArray(
        productContainer.productId,
        rows.map((r) => r.id),
      ),
    );
  const open = new Map<string, ContainerRow>();
  for (const r of rows) {
    const c = pickOpen(
      containers.filter((x) => x.productId === r.id),
      today,
    );
    if (c) open.set(r.id, c);
  }
  const sums = await tx
    .select({ containerId: productUse.containerId, used: sql<number>`sum(${productUse.amount})::float8` })
    .from(productUse)
    .where(
      inArray(
        productUse.containerId,
        [...open.values()].map((c) => c.id),
      ),
    )
    .groupBy(productUse.containerId);
  const usedBy = new Map(sums.map((s) => [s.containerId, s.used]));
  const prices = await containerPrices(tx, [...open.values()]);
  return rows.map((r) => {
    const c = open.get(r.id);
    const unit = r.unit as ProductUnit;
    const used = c ? (usedBy.get(c.id) ?? 0) : 0;
    return {
      id: r.id,
      name: r.name,
      aliases: r.aliases,
      product_role: r.productRole as ProductRole,
      unit,
      dose_per_l: r.dosePerL,
      dose_by_stage: r.doseByStage as Partial<Record<SpeciesStage, number>>,
      notes: r.notes,
      archived_at: r.archivedAt?.toISOString() ?? null,
      created_at: r.createdAt.toISOString(),
      container: c ? containerView(c, prices) : null,
      used_small: used,
      left_pct: c ? roundLeft(percentLeft(c.size, unit, used)) : null,
      left_pcs: c && unit === "pcs" ? Math.max(0, Math.round(c.size - used)) : null,
    };
  });
}

const one = async (tx: Executor, row: ProductRow, today: string) => (await productViews(tx, [row], today))[0]!;

const roleRank = (r: string) => PRODUCT_ROLES.indexOf(r as ProductRole);

/** By role (the shelf order), then name A to Z. Archived ones only on request. */
export async function listProducts(db: Db, q: { include_archived?: boolean }, today: string): Promise<ProductView[]> {
  const rows = await db.select().from(product);
  const kept = q.include_archived ? rows : rows.filter((r) => !r.archivedAt);
  kept.sort((a, b) => roleRank(a.productRole) - roleRank(b.productRole) || a.name.localeCompare(b.name));
  return productViews(db, kept, today);
}

/** Use rows as views (the caller's rows, any products): target names and the care or treatment log. */
export async function useViews(tx: Executor, rows: (typeof productUse.$inferSelect)[]): Promise<UseView[]> {
  if (rows.length === 0) return [];
  const products = await tx
    .select({ id: product.id, name: product.name, unit: product.unit })
    .from(product)
    .where(
      inArray(
        product.id,
        rows.map((r) => r.productId),
      ),
    );
  const pById = new Map(products.map((p) => [p.id, p]));
  const logIds = [...new Set(rows.flatMap((r) => (r.maintenanceId ? [r.maintenanceId] : [])))];
  const kinds = logIds.length
    ? await tx
        .select({ id: maintenance.id, kind: maintenance.kind })
        .from(maintenance)
        .where(inArray(maintenance.id, logIds))
    : [];
  const kindById = new Map(kinds.map((k) => [k.id, k.kind as CareKind]));
  const nameOf = await useTargetNames(tx, rows);
  return rows.map((r) => {
    const p = pById.get(r.productId);
    return {
      id: r.id,
      product_id: r.productId,
      product_name: p?.name ?? "",
      amount: r.amount,
      unit: smallUnit((p?.unit ?? "ml") as ProductUnit),
      time: r.time.toISOString(),
      target: { type: r.targetType as UseTarget, id: r.targetId, name: nameOf(r.targetType, r.targetId) },
      context: r.context as UseContext,
      log: r.maintenanceId
        ? {
            type: "maintenance" as const,
            id: r.maintenanceId,
            ...(kindById.has(r.maintenanceId) && { kind: kindById.get(r.maintenanceId)! }),
          }
        : r.treatmentId
          ? { type: "treatment" as const, id: r.treatmentId }
          : null,
    };
  });
}

export async function getProduct(db: Db, id: string, today: string): Promise<ProductDetail> {
  const [row] = await db.select().from(product).where(eq(product.id, id));
  if (!row) throw new NotFoundError(PRODUCT_MESSAGES.noProduct);
  const containers = await db
    .select()
    .from(productContainer)
    .where(eq(productContainer.productId, id))
    .orderBy(desc(productContainer.openedOn), desc(productContainer.createdAt));
  const uses = await db
    .select()
    .from(productUse)
    .where(eq(productUse.productId, id))
    .orderBy(desc(productUse.time), desc(productUse.createdAt))
    .limit(20);
  const prices = await containerPrices(db, containers);
  return {
    ...(await one(db, row, today)),
    containers: containers.map((c) => containerView(c, prices)),
    recent_uses: await useViews(db, uses),
  };
}

/** The product row, locked for the rest of the transaction. */
async function lockProduct(tx: Executor, id: string): Promise<ProductRow> {
  const [row] = await tx.select().from(product).where(eq(product.id, id)).for("update");
  if (!row) throw new NotFoundError(PRODUCT_MESSAGES.noProduct);
  return row;
}

const hasUses = async (tx: Executor, id: string) =>
  (await tx.select({ id: productUse.id }).from(productUse).where(eq(productUse.productId, id)).limit(1)).length > 0;

export async function createProduct(db: Db, input: ProductInput, today: string): Promise<ProductView> {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .insert(product)
      .values({
        name: input.name,
        aliases: assertAliases(input.name, input.aliases),
        productRole: input.product_role,
        unit: input.unit,
        dosePerL: input.dose_per_l ?? null,
        doseByStage: input.dose_by_stage ?? {},
        notes: input.notes || null,
      })
      .returning();
    let lineId: string | null = null;
    if (input.purchase_line_id) {
      // A general line from a purchase made before the product existed: it becomes this product's.
      const [line] = await tx
        .select()
        .from(purchaseLine)
        .where(eq(purchaseLine.id, input.purchase_line_id))
        .for("update");
      if (!line || line.linkType || line.splitMode)
        throw new HttpError(400, "invalid_input", "That purchase line is already linked or split");
      await tx.update(purchaseLine).set({ linkType: "product", linkId: row!.id }).where(eq(purchaseLine.id, line.id));
      await recordLinkedToProduct(tx, line, row!.id);
      lineId = line.id;
    } else if (input.price_minor !== undefined) {
      lineId = (
        await createLinePurchase(tx, {
          boughtOn: today,
          what: row!.name,
          amountMinor: input.price_minor,
          link: { type: "product", id: row!.id },
        })
      ).line.id;
    }
    await tx
      .insert(productContainer)
      .values({ productId: row!.id, size: input.size, openedOn: today, purchaseLineId: lineId });
    await record(tx, {
      action: "product.create",
      ...target(row!),
      data: {
        product_role: row!.productRole,
        unit: row!.unit,
        size: input.size,
        ...(lineId && { purchase_line_id: lineId }),
        ...(lineId && input.price_minor !== undefined && { typed_line: lineId }),
      },
    });
    return one(tx, row!, today);
  });
}

export async function patchProduct(db: Db, id: string, input: ProductPatch, today: string): Promise<ProductView> {
  return db.transaction(async (tx) => {
    const old = await lockProduct(tx, id);
    const oldUnit = old.unit as ProductUnit;
    const unit = input.unit ?? oldUnit;
    if (smallUnit(unit) !== smallUnit(oldUnit) && (await hasUses(tx, id))) {
      throw new ConflictError(PRODUCT_MESSAGES.unitLocked);
    }
    const containers = await tx.select().from(productContainer).where(eq(productContainer.productId, id));
    // undefined only for damaged data (no container): a size given opens one today.
    const open = pickOpen(containers, today);
    const factor = toSmall(1, oldUnit) / toSmall(1, unit);
    // l <-> ml keeps the same amount in the bottle: sizes follow the unit unless a new size is given.
    if (unit !== oldUnit && smallUnit(unit) === smallUnit(oldUnit)) {
      await tx
        .update(productContainer)
        .set({ size: sql`${productContainer.size} * ${factor}` })
        .where(eq(productContainer.productId, id));
    }
    if (input.size !== undefined && open) {
      await tx.update(productContainer).set({ size: input.size }).where(eq(productContainer.id, open.id));
    } else if (input.size !== undefined) {
      await tx.insert(productContainer).values({ productId: id, size: input.size, openedOn: today });
    }
    const text = (v: string | null | undefined, prev: string | null) => (v !== undefined ? v || null : prev);
    const before = {
      name: old.name,
      aliases: old.aliases,
      product_role: old.productRole,
      unit: old.unit,
      dose_per_l: old.dosePerL,
      dose_by_stage: old.doseByStage,
      notes: old.notes,
      size: open?.size ?? null,
    };
    const after = {
      name: input.name ?? old.name,
      aliases: aliasPatch(old.aliases, input.aliases, input.name ?? old.name),
      product_role: input.product_role ?? old.productRole,
      unit,
      dose_per_l: input.dose_per_l !== undefined ? input.dose_per_l : old.dosePerL,
      dose_by_stage: input.dose_by_stage ?? old.doseByStage,
      notes: text(input.notes, old.notes),
      // Only l <-> ml (or kg <-> g) rescales the containers; a change between families keeps the number.
      size:
        input.size ??
        (open && unit !== oldUnit && smallUnit(unit) === smallUnit(oldUnit)
          ? open.size * factor
          : (open?.size ?? null)),
    };
    const [row] = await tx
      .update(product)
      .set({
        name: after.name,
        aliases: after.aliases,
        productRole: after.product_role,
        unit: after.unit,
        dosePerL: after.dose_per_l,
        doseByStage: after.dose_by_stage,
        notes: after.notes,
      })
      .where(eq(product.id, id))
      .returning();
    const diff = changes(before, after, Object.keys(after) as (keyof typeof after)[]);
    if (diff) await record(tx, { action: "product.update", ...target(row!), data: { changes: diff } });
    return one(tx, row!, today);
  });
}

/**
 * A new bottle: size defaults to the last one's, the day to today. Uses before its day keep their container; a
 * back-dated one takes the uses from its day on that sit on a container opened before it.
 */
export async function openContainer(
  db: Db,
  id: string,
  input: ProductContainerInput,
  today: string,
): Promise<ProductView> {
  return db.transaction(async (tx) => {
    const row = await lockProduct(tx, id);
    const rows = await tx.select().from(productContainer).where(eq(productContainer.productId, id));
    const size = input.size ?? pickOpen(rows, today)?.size;
    if (size === undefined) throw new HttpError(400, "invalid_input", PRODUCT_MESSAGES.sizeNeeded);
    const openedOn = input.opened_on ?? today;
    let lineId: string | null = null;
    if (input.purchase_line_id && input.price_minor !== undefined)
      throw new HttpError(400, "invalid_input", "Give a purchase line or a price, not both");
    if (input.purchase_line_id) {
      const free = (await unopenedLines(tx, id)).find((l) => l.line_id === input.purchase_line_id);
      if (!free) throw new HttpError(400, "invalid_input", "That purchase has nothing left to open for this product");
      lineId = free.line_id;
    } else if (input.price_minor !== undefined) {
      const made = await createLinePurchase(tx, {
        boughtOn: openedOn,
        what: row.name,
        amountMinor: input.price_minor,
        link: { type: "product", id },
      });
      lineId = made.line.id;
    } else if (input.purchase_line_id === undefined) {
      lineId = (await unopenedLines(tx, id))[0]?.line_id ?? null;
    }
    const [fresh] = await tx
      .insert(productContainer)
      .values({ productId: id, size, openedOn, purchaseLineId: lineId })
      .returning();
    if (openedOn < today) await repointUses(tx, id, fresh!);
    await record(tx, {
      action: "product.open_container",
      ...target(row),
      data: {
        size,
        opened_on: openedOn,
        ...(lineId && { purchase_line_id: lineId }),
        ...(lineId && input.price_minor !== undefined && { typed_line: lineId }),
      },
    });
    return one(tx, row, today);
  });
}

/**
 * Sets or changes a container's price: a line for this product with one still to open (the checks a new container
 * gets), a typed price (a one-line purchase on the day it was opened), or null for none.
 */
export async function setContainerPrice(
  db: Db,
  id: string,
  containerId: string,
  input: ContainerPriceInput,
  today: string,
): Promise<ProductView> {
  return db.transaction(async (tx) => {
    const row = await lockProduct(tx, id);
    const [c] = await tx
      .select()
      .from(productContainer)
      .where(and(eq(productContainer.id, containerId), eq(productContainer.productId, id)))
      .for("update");
    if (!c)
      throw new NotFoundError(`No such ${containerWord(row.productRole as ProductRole, row.unit as ProductUnit)}`);
    const before = (await containerPrices(tx, [c])).get(c.id)?.unit_minor ?? null;
    // A price the app made for this container (a typed one) is edited in place, or goes when it's replaced.
    const auto = await autoPricePurchase(tx, c.purchaseLineId, id, c.id);
    let lineId: string | null;
    let typed: string | null = null;
    if (input.price_minor !== undefined && auto) {
      await repriceAutoPurchase(tx, auto, input.price_minor);
      lineId = c.purchaseLineId;
    } else if (input.price_minor !== undefined) {
      lineId = (
        await createLinePurchase(tx, {
          boughtOn: c.openedOn,
          what: row.name,
          amountMinor: input.price_minor,
          link: { type: "product", id },
        })
      ).line.id;
      typed = lineId;
    } else if (input.purchase_line_id) {
      lineId = input.purchase_line_id;
      if (lineId !== c.purchaseLineId && !(await unopenedLines(tx, id)).some((l) => l.line_id === lineId))
        throw new HttpError(400, "invalid_input", "That purchase has nothing left to open for this product");
    } else {
      lineId = null;
    }
    if (lineId !== c.purchaseLineId) {
      await tx.update(productContainer).set({ purchaseLineId: lineId }).where(eq(productContainer.id, c.id));
      // A grower's own receipt line just goes back to unopened; the app's own price purchase goes.
      if (auto) await dropAutoPurchase(tx, auto);
    }
    const [fresh] = await tx.select().from(productContainer).where(eq(productContainer.id, c.id));
    const after = (await containerPrices(tx, [fresh!])).get(c.id)?.unit_minor ?? null;
    if (after === before && lineId === c.purchaseLineId) return one(tx, row, today);
    await record(tx, {
      action: "product.update",
      ...target(row),
      data: { changes: { price: [before, after] }, opened_on: c.openedOn, ...(typed && { typed_line: typed }) },
    });
    return one(tx, row, today);
  });
}

/** Uses on or after a back-dated container's day move to it from the container open before it. */
async function repointUses(tx: Executor, productId: string, fresh: ContainerRow) {
  const containers = await tx.select().from(productContainer).where(eq(productContainer.productId, productId));
  const openedOn = new Map(containers.map((c) => [c.id, c.openedOn]));
  // A day before the container's in UTC: the grower's local day decides, worked out below.
  const from = new Date(`${fresh.openedOn}T00:00:00Z`);
  from.setUTCDate(from.getUTCDate() - 1);
  const uses = await tx
    .select({ id: productUse.id, containerId: productUse.containerId, time: productUse.time })
    .from(productUse)
    .where(and(eq(productUse.productId, productId), gte(productUse.time, from)));
  const zone = await timezoneFor(tx, { timezone: defaultTimezone() });
  const moved = uses.filter((u) => {
    if ((openedOn.get(u.containerId) ?? "") >= fresh.openedOn) return false;
    return pickOpen(containers, todayIn(zone, u.time))?.id === fresh.id;
  });
  if (moved.length)
    await tx
      .update(productUse)
      .set({ containerId: fresh.id })
      .where(
        inArray(
          productUse.id,
          moved.map((u) => u.id),
        ),
      );
}

async function setArchived(db: Db, id: string, today: string, archived: boolean): Promise<ProductView> {
  return db.transaction(async (tx) => {
    const old = await lockProduct(tx, id);
    if (!!old.archivedAt === archived) return one(tx, old, today);
    const [row] = await tx
      .update(product)
      .set({ archivedAt: archived ? clockNow() : null })
      .where(eq(product.id, id))
      .returning();
    await record(tx, { action: archived ? "product.archive" : "product.restore", ...target(row!) });
    return one(tx, row!, today);
  });
}

export const archiveProduct = (db: Db, id: string, today: string) => setArchived(db, id, today, true);
export const restoreProduct = (db: Db, id: string, today: string) => setArchived(db, id, today, false);

export async function deleteProduct(db: Db, photoDir: string, id: string): Promise<{ deleted: true }> {
  const files = await db.transaction(async (tx) => {
    const row = await lockProduct(tx, id);
    if (await hasUses(tx, id)) throw new ConflictError(PRODUCT_MESSAGES.hasUses);
    const [bought] = await tx
      .select({ id: purchaseLine.id })
      .from(purchaseLine)
      .where(and(eq(purchaseLine.linkType, "product"), eq(purchaseLine.linkId, id)))
      .limit(1);
    if (bought) throw new ConflictError(PRODUCT_MESSAGES.hasPurchases);
    // Its row is locked, so a photo being added waits and then finds no product.
    const photoFiles = await deleteOwnedPhotos(tx, "product", [id]);
    await tx.delete(product).where(eq(product.id, id));
    await record(tx, { action: "product.delete", ...target(row) });
    return photoFiles;
  });
  await removePhotoFiles(photoDir, files);
  return { deleted: true };
}
