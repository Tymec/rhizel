import {
  type CareKind,
  NUTRIENT_CARE_KINDS,
  PRODUCT_MESSAGES,
  PRODUCT_ROLES,
  type ProductRole,
  type ProductUnit,
  smallUnit,
  type TimelineUse,
  todayIn,
  type UpkeepScope,
  type UseContext,
  type UseLine,
  type UseLogInput,
  type UseQuery,
  type UseSetInput,
  UseSetSchema,
  type UseTarget,
  type UseView,
} from "@rhizel/shared";
import { and, desc, eq, inArray } from "drizzle-orm";
import { placeOf, record } from "../activity/record.js";
import { assertScope, scopeTarget, when } from "../care/logs.js";
import { clockMs } from "../clock.js";
import { defaultTimezone } from "../config.js";
import { useTargetNames } from "../costs/names.js";
import type { Db, Executor } from "../db/client.js";
import { healthIssue, maintenance, product, productUse, seedBatch, treatment } from "../db/schema.js";
import { HttpError, NotFoundError } from "../errors.js";
import { timezoneFor } from "../settings/service.js";
import { openContainerAt, useViews } from "./products.js";

/** Entry order: uses written together are stamped in the order given. */
const byEntry = (a: { createdAt: Date; id: string }, b: { createdAt: Date; id: string }) =>
  a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id);

/** The grower's zone, falling back like the config does when Settings has none. */
const zoneOf = (tx: Executor) => timezoneFor(tx, { timezone: defaultTimezone() });

/** A use as it goes into an activity entry's data. */
const useLines = (views: UseView[]) => views.map((u) => ({ product: u.product_name, amount: u.amount, unit: u.unit }));

/** `uses` for an activity entry's data, only when there are any. */
export const usesData = (views: UseView[]) => (views.length ? { uses: useLines(views) } : {});

/**
 * Writes the products used, in the caller's transaction. An unknown or finished (archived) product throws 400, so
 * the log they came with isn't saved either. Each use lands on the container open on its day.
 */
export async function writeUses(
  tx: Executor,
  /** `createdAt` keeps a rewritten line in the place of the one it replaces. */
  lines: (UseLine & { createdAt?: Date })[],
  at: {
    time: Date;
    target: { type: UseTarget; id: string };
    context: UseContext;
    maintenanceId?: string;
    treatmentId?: string;
    note?: string;
  },
): Promise<UseView[]> {
  if (lines.length === 0) return [];
  const ids = [...new Set(lines.map((l) => l.product_id))];
  // Shared locks: an archive or delete of these products waits for this write.
  const rows = await tx.select().from(product).where(inArray(product.id, ids)).for("share");
  const byId = new Map(rows.map((r) => [r.id, r]));
  for (const id of ids) {
    const p = byId.get(id);
    if (!p) throw new HttpError(400, "invalid_input", PRODUCT_MESSAGES.noProduct);
    if (p.archivedAt) throw new HttpError(400, "invalid_input", PRODUCT_MESSAGES.finished(p.name));
  }
  const day = todayIn(await zoneOf(tx), at.time);
  // Rows written together get created_at one millisecond apart, so reads (created_at, id) give entry order.
  const start = clockMs();
  const values = [];
  for (const [n, l] of lines.entries()) {
    const container = await openContainerAt(tx, l.product_id, day);
    values.push({
      productId: l.product_id,
      containerId: container.id,
      amount: l.amount,
      time: at.time,
      targetType: at.target.type,
      targetId: at.target.id,
      maintenanceId: at.maintenanceId ?? null,
      treatmentId: at.treatmentId ?? null,
      context: at.context,
      note: at.note?.trim() || null,
      createdAt: l.createdAt ?? new Date(start + n),
    });
  }
  const inserted = await tx.insert(productUse).values(values).returning();
  return useViews(tx, inserted.sort(byEntry));
}

/** Moves one target's uses of one context to `time`, each onto the container open on its new day. */
export async function retimeUses(
  tx: Executor,
  target: { type: UseTarget; id: string },
  context: UseContext,
  time: Date,
): Promise<void> {
  const rows = await tx
    .select({ id: productUse.id, productId: productUse.productId })
    .from(productUse)
    .where(
      and(eq(productUse.targetType, target.type), eq(productUse.targetId, target.id), eq(productUse.context, context)),
    );
  if (rows.length === 0) return;
  const day = todayIn(await zoneOf(tx), time);
  for (const r of rows) {
    const container = await openContainerAt(tx, r.productId, day);
    await tx.update(productUse).set({ time, containerId: container.id }).where(eq(productUse.id, r.id));
  }
}

/** The plant a treatment is on, through its health issue. */
async function treatmentOf(tx: Executor, id: string) {
  const [row] = await tx
    .select({ id: treatment.id, time: treatment.time, what: treatment.what, plantId: healthIssue.plantId })
    .from(treatment)
    .innerJoin(healthIssue, eq(healthIssue.id, treatment.healthIssueId))
    .where(eq(treatment.id, id))
    .for("update", { of: treatment });
  if (!row) throw new NotFoundError("No such treatment");
  return row;
}

/** Replaces the products used on one care log or treatment; its target, time and context come from the log. */
export const setLogUses = (db: Db, input: UseSetInput): Promise<UseView[]> =>
  db.transaction((tx) => replaceLogUses(tx, input, false));

/** Adds one line to a log's uses, keeping the ones it has: read and replaced under the log's lock. */
export async function appendLogUse(
  db: Db,
  input: { maintenance_id?: string; treatment_id?: string; product_id: string; amount: number },
): Promise<UseView[]> {
  const { product_id, amount, ...log } = input;
  const set = UseSetSchema.parse({ ...log, uses: [{ product_id, amount }] });
  return db.transaction((tx) => replaceLogUses(tx, set, true));
}

/**
 * With `append`, `input.uses` is added after the log's current uses instead of replacing them. Rows that stay (an
 * append's, or a replace's with the same product and amount) are left as they are: same id, same container. Only the
 * differences are written, so a product finished since the log was made doesn't block editing the rest; a new or
 * changed line of a finished product is refused. `litres` goes on a care log's data (a treatment has none). An edit
 * that changes nothing records nothing.
 */
async function replaceLogUses(tx: Executor, input: UseSetInput, append: boolean): Promise<UseView[]> {
  let at: Parameters<typeof writeUses>[2];
  let entry: { type: "maintenance" | "treatment"; id: string };
  let extra: Record<string, unknown>;
  let litresChanged = false;
  if (input.maintenance_id) {
    const [m] = await tx.select().from(maintenance).where(eq(maintenance.id, input.maintenance_id)).for("update");
    if (!m) throw new NotFoundError("No such log entry");
    const data = (m.data ?? {}) as Record<string, unknown>;
    // Litres only mean something on a nutrient kind (fertilize, change water…); elsewhere they're ignored.
    const nutrient = NUTRIENT_CARE_KINDS.includes(m.kind as CareKind);
    if (nutrient && input.litres !== undefined && data.litres !== input.litres) {
      await tx
        .update(maintenance)
        .set({ data: { ...data, litres: input.litres } })
        .where(eq(maintenance.id, m.id));
      litresChanged = true;
    }
    at = {
      time: m.time,
      target: { type: m.scopeType as UpkeepScope, id: m.scopeId },
      context: "care",
      maintenanceId: m.id,
    };
    entry = { type: "maintenance", id: m.id };
    extra = { kind: m.kind };
  } else {
    const tr = await treatmentOf(tx, input.treatment_id!);
    at = { time: tr.time, target: { type: "plant", id: tr.plantId }, context: "treatment", treatmentId: tr.id };
    entry = { type: "treatment", id: tr.id };
    extra = { what: tr.what };
  }
  const ofLog = input.maintenance_id
    ? eq(productUse.maintenanceId, input.maintenance_id)
    : eq(productUse.treatmentId, input.treatment_id!);
  const current = (await tx.select().from(productUse).where(ofLog)).sort(byEntry);
  // Each wanted line takes a current row with the same product and amount, if one is left; the rest is new.
  const kept = new Set<string>();
  const added: UseLine[] = [];
  for (const l of input.uses) {
    const match = append
      ? undefined
      : current.find((r) => !kept.has(r.id) && r.productId === l.product_id && r.amount === l.amount);
    if (match) kept.add(match.id);
    else added.push(l);
  }
  const left = append ? [] : current.filter((r) => !kept.has(r.id));
  const removed = left.length;
  if (left.length)
    await tx.delete(productUse).where(
      inArray(
        productUse.id,
        left.map((r) => r.id),
      ),
    );
  // A line whose amount changed takes the place of the row it replaces (the same product's, in order).
  const placed = added.map((l) => {
    const i = left.findIndex((r) => r.productId === l.product_id);
    if (i === -1) return l;
    const [was] = left.splice(i, 1);
    return { ...l, createdAt: was!.createdAt };
  });
  await writeUses(tx, placed, at);
  const views = await useViews(tx, (await tx.select().from(productUse).where(ofLog)).sort(byEntry));
  if (added.length === 0 && removed === 0 && !litresChanged) return views;
  const target = at.target as { type: UpkeepScope; id: string };
  await record(tx, {
    action: "use.set",
    // No entry: the log was made by whoever made it; an entry here would relabel it in withVia.
    ...(await scopeTarget(tx, target)),
    data: {
      log: entry,
      ...extra,
      uses: useLines(views),
      replaced: append ? 0 : current.length,
      ...(litresChanged && { litres: input.litres }),
    },
  });
  return views;
}

/** A use target as an activity target, with its room; 404 when it doesn't exist. */
async function useTarget(tx: Executor, type: UseTarget, id: string) {
  if (type === "batch") {
    const [b] = await tx.select({ id: seedBatch.id }).from(seedBatch).where(eq(seedBatch.id, id));
    if (!b) throw new NotFoundError("No such seed batch");
  } else await assertScope(tx, type, id);
  const name = (await useTargetNames(tx, [{ targetType: type, targetId: id }]))(type, id);
  return { target: { type, id, label: name }, placeId: await placeOf(tx, { type, id }) };
}

/** A use on its own, not tied to a log. */
export async function logUse(db: Db, input: UseLogInput): Promise<UseView> {
  return db.transaction(async (tx) => {
    const t = await useTarget(tx, input.target_type, input.target_id);
    const [view] = await writeUses(tx, [{ product_id: input.product_id, amount: input.amount }], {
      time: when(input.at),
      target: { type: input.target_type, id: input.target_id },
      context: "other",
      note: input.note,
    });
    await record(tx, {
      action: "use.log",
      ...t,
      entry: { type: "use", id: view!.id },
      data: { ...useLines([view!])[0], ...(input.note?.trim() && { note: input.note.trim() }) },
    });
    return view!;
  });
}

export async function deleteUse(db: Db, id: string): Promise<{ deleted: true }> {
  return db.transaction(async (tx) => {
    const [row] = await tx.select().from(productUse).where(eq(productUse.id, id)).for("update");
    if (!row) throw new NotFoundError("No such use");
    const [view] = await useViews(tx, [row]);
    await tx.delete(productUse).where(eq(productUse.id, id));
    const type = row.targetType as UseTarget;
    await record(tx, {
      action: "use.delete",
      target: { type, id: row.targetId, label: view!.target.name },
      placeId: await placeOf(tx, { type, id: row.targetId }),
      entry: { type: "use", id },
      data: useLines([view!])[0],
    });
    return { deleted: true };
  });
}

/** Uses on one target, newest first (20 unless asked). */
export async function listUses(db: Executor, q: UseQuery): Promise<UseView[]> {
  const rows = await db
    .select()
    .from(productUse)
    .where(and(eq(productUse.targetType, q.target_type), eq(productUse.targetId, q.target_id)))
    .orderBy(desc(productUse.time), desc(productUse.createdAt), desc(productUse.id))
    .limit(q.limit ?? 20);
  return useViews(db, rows);
}

/** Shelf order: by role, then name (for the dose list). */
export const shelfOrder = (a: { role: string; name: string }, b: { role: string; name: string }) =>
  PRODUCT_ROLES.indexOf(a.role as ProductRole) - PRODUCT_ROLES.indexOf(b.role as ProductRole) ||
  a.name.localeCompare(b.name);

/** Timeline lines for care logs and treatments, keyed by log id, in the order they were entered. */
export async function timelineUses(
  tx: Executor,
  logs: { maintenance?: string[]; treatment?: string[] },
): Promise<Map<string, TimelineUse[]>> {
  const out = new Map<string, TimelineUse[]>();
  const fetch = async (col: typeof productUse.maintenanceId | typeof productUse.treatmentId, ids: string[]) => {
    if (ids.length === 0) return;
    const rows = await tx
      .select({
        log: col,
        productId: productUse.productId,
        amount: productUse.amount,
        name: product.name,
        unit: product.unit,
        role: product.productRole,
        createdAt: productUse.createdAt,
        id: productUse.id,
      })
      .from(productUse)
      .innerJoin(product, eq(product.id, productUse.productId))
      .where(inArray(col, ids));
    for (const r of rows.sort(byEntry)) {
      const list = out.get(r.log!) ?? [];
      list.push({
        product_id: r.productId,
        product_name: r.name,
        amount: r.amount,
        unit: smallUnit(r.unit as ProductUnit),
      });
      out.set(r.log!, list);
    }
  };
  await fetch(productUse.maintenanceId, logs.maintenance ?? []);
  await fetch(productUse.treatmentId, logs.treatment ?? []);
  return out;
}
