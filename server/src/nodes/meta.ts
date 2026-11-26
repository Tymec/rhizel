import type { Meta } from "@rhizel/protocol";
import { and, eq, isNull, notInArray, sql } from "drizzle-orm";
import type { Executor } from "../db/client.js";
import { entity, node } from "../db/schema.js";

/**
 * A node described itself (03 §4): an unknown id becomes a waiting node; entities it no longer lists get `gone_at`,
 * ones that come back lose it. Nothing is deleted. Returns whether the node was new.
 */
export async function applyMeta(tx: Executor, meta: Meta, now: Date): Promise<{ created: boolean; removed: boolean }> {
  const [old] = await tx.select({ status: node.status }).from(node).where(eq(node.id, meta.id)).for("update");
  if (old?.status === "removed") return { created: false, removed: true };
  const fields = {
    role: meta.role,
    power: meta.power ?? "usb",
    reportS: meta.report_s ?? null,
    lastMeta: meta as Record<string, unknown>,
    metaAt: now,
  };
  if (old) await tx.update(node).set(fields).where(eq(node.id, meta.id));
  else await tx.insert(node).values({ id: meta.id, ...fields });

  const ids = meta.entities.map((e) => e.id);
  for (const e of meta.entities) {
    const { id, kind, class: cls, unit, ...rest } = e;
    const row = { kind, class: cls ?? null, unit: unit ?? null, meta: rest, goneAt: null };
    await tx
      .insert(entity)
      .values({ nodeId: meta.id, entityId: id, ...row, firstSeenAt: now })
      .onConflictDoUpdate({ target: [entity.nodeId, entity.entityId], set: row });
  }
  await tx
    .update(entity)
    .set({ goneAt: now })
    .where(
      and(eq(entity.nodeId, meta.id), isNull(entity.goneAt), ids.length ? notInArray(entity.entityId, ids) : sql`true`),
    );
  return { created: !old, removed: false };
}
