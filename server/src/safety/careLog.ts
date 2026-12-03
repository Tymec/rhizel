import { entityWords, isFloorSentinel, isT2Probe } from "@rhizel/shared";
import { and, eq, gte, isNull, lte } from "drizzle-orm";
import type { Executor } from "../db/client.js";
import { binding, entity, maintenance } from "../db/schema.js";

export type MaintenanceCareLogInput = {
  nodeId: string;
  scope: string;
  action: "on" | "off";
  minutes?: number;
  by?: string | null;
  reason?: string | null;
  at: Date;
};

/**
 * WS-MNT-07: records a short `check` maintenance log entry on every system covered by a tray/containment
 * maintenance scope, deduping closely-spaced writes from UI route + node event.
 */
export async function logSafetyMaintenanceCare(db: Executor, input: MaintenanceCareLogInput): Promise<void> {
  const { nodeId, scope, action, minutes, by, reason, at } = input;
  const rows = await db
    .select({
      entityId: binding.entityId,
      targetId: binding.targetId,
      role: binding.role,
      class: entity.class,
      meta: entity.meta,
    })
    .from(binding)
    .innerJoin(entity, and(eq(entity.nodeId, binding.nodeId), eq(entity.entityId, binding.entityId)))
    .where(
      and(eq(binding.nodeId, nodeId), eq(binding.targetType, "system"), isNull(binding.validTo), isNull(entity.goneAt)),
    );

  const matching =
    scope === "all_t1"
      ? rows.filter(
          (r) =>
            r.class === "leak" &&
            !isFloorSentinel({ id: r.entityId, role: r.role, meta: r.meta }) &&
            !isT2Probe({ id: r.entityId, role: r.role, meta: r.meta }),
        )
      : rows.filter((r) => r.entityId === scope);

  const systemIds = [...new Set(matching.map((r) => r.targetId))];
  if (systemIds.length === 0) return;

  const label = scope === "all_t1" ? "all T1 trays" : entityWords(scope);
  const who = by ? ` (${by})` : "";
  const note =
    action === "on"
      ? `Safety maintenance started on ${label}${minutes ? ` for ${minutes} min` : ""}${who}`
      : `Safety maintenance ended on ${label}${reason ? ` · ${reason.replaceAll("_", " ")}` : ""}${who}`;
  const dedupeActionPrefix = action === "on" ? "Safety maintenance started on " : "Safety maintenance ended on ";

  const lo = new Date(at.getTime() - 15_000);
  const hi = new Date(at.getTime() + 15_000);

  for (const systemId of systemIds) {
    const existing = await db
      .select({ id: maintenance.id, note: maintenance.note })
      .from(maintenance)
      .where(
        and(
          eq(maintenance.scopeType, "system"),
          eq(maintenance.scopeId, systemId),
          eq(maintenance.kind, "check"),
          gte(maintenance.time, lo),
          lte(maintenance.time, hi),
        ),
      );
    // Dedupe exact scope OR `all_t1` vs per-tray event echoes within ±15 s.
    const exact = existing.find((e) => e.note?.startsWith(`${dedupeActionPrefix}${label}`));
    if (exact) {
      // The node's own event can carry a reason (e.g. wet on exit) that the app's plain "ended" write lacked.
      if (reason && reason !== "ended" && !exact.note?.includes(reason.replaceAll("_", " ")))
        await db.update(maintenance).set({ note }).where(eq(maintenance.id, exact.id));
      continue;
    }
    if (existing.some((e) => e.note?.startsWith(`${dedupeActionPrefix}all T1 trays`))) continue;
    await db.insert(maintenance).values({
      scopeType: "system",
      scopeId: systemId,
      kind: "check",
      time: at,
      data: {},
      note,
    });
  }
}
