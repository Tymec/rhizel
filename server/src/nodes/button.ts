import {
  buttonKinds,
  type CareKind,
  type LiveEvent,
  type MaintenanceInput,
  PRESS_DEDUPE_MS,
  PRESS_GRACE_MS,
} from "@rhizel/shared";
import { and, eq, inArray, lt, sql } from "drizzle-orm";
import { withActor } from "../activity/context.js";
import { record } from "../activity/record.js";
import { addMaintenance, scopeTarget } from "../care/logs.js";
import type { Db, Tx } from "../db/client.js";
import { nodeEvent, task } from "../db/schema.js";
import type { IngestLog } from "../ingest/bad.js";
import { lastPotLog, potContext } from "./pot.js";

export type ButtonResult = "logged" | "ignored" | "nothing" | "duplicate" | "refused" | "failed";
type Emit = (e: LiveEvent) => void;

/** On a press event whose care failed: its redelivery tries the care again. */
const CARE_FAILED = "failed";

/** The roles a pot node's own reading has on its pot: the binding that says which pot the node is on. */
const POT_ROLES = ["soil_moisture", "level_pot"];

/**
 * A pot node's button (MG design, Button). The server decides what a press means, so a changed action applies at
 * once: Watered logs the pot's water kind, Fed feeding and watering, Misted and Checked theirs, Nothing only keeps
 * the event. The log takes the press time (a buffered press is backdated); a log of the kind on the pot in the last
 * 10 minutes, or a newer one, makes the press do nothing (shown in Activity); redeliveries of one press are deduped
 * by node + time. It never moves water and never touches an interlock: it only writes care logs and closes tasks.
 *
 * `pressAt` is the press's believable node time (the caller's `nodeClock`), else arrival.
 */
export async function handleButtonPress(
  db: Db,
  i: { nodeId: string; pressAt: Date; emit?: Emit; log?: IngestLog },
): Promise<ButtonResult> {
  const { nodeId, pressAt } = i;
  let closedIds: { id: string; systemId: string }[] = [];
  const result = await db.transaction(async (outer): Promise<ButtonResult> => {
    // The partial unique index (node, time) WHERE type = 'button_press' drops a redelivered press.
    const [ev] = await outer
      .insert(nodeEvent)
      .values({ nodeId, type: "button_press", time: pressAt, data: {} })
      .onConflictDoNothing()
      .returning({ id: nodeEvent.id });
    let retry: string | null = null;
    if (!ev) {
      // A redelivered press does its care again only when the first try failed (locked: two redeliveries at
      // once try it once).
      const [old] = await outer
        .select({ id: nodeEvent.id, data: nodeEvent.data })
        .from(nodeEvent)
        .where(and(eq(nodeEvent.nodeId, nodeId), eq(nodeEvent.type, "button_press"), eq(nodeEvent.time, pressAt)))
        .for("update");
      if (old?.data.care !== CARE_FAILED) return "duplicate";
      retry = old.id;
    }
    const eventId = ev?.id ?? retry!;
    // The care in a savepoint: if it fails, the press is still kept (and the wake still answered), only unlogged,
    // and marked so its redelivery tries again.
    try {
      const res = await outer.transaction((tx) => pressCare(tx, nodeId, pressAt, closedIds));
      if (retry)
        await outer
          .update(nodeEvent)
          .set({ data: sql`${nodeEvent.data} - 'care'` })
          .where(eq(nodeEvent.id, retry));
      return res;
    } catch (err) {
      closedIds = [];
      // A failed query's own words are in its cause.
      const cause = (err as { cause?: unknown }).cause;
      i.log?.warn({ err: String(cause ?? err), node: nodeId }, "logging a button press's care failed");
      await outer
        .update(nodeEvent)
        .set({ data: sql`${nodeEvent.data} || ${JSON.stringify({ care: CARE_FAILED })}::jsonb` })
        .where(eq(nodeEvent.id, eventId));
      return "failed";
    }
  });
  // After the commit: listeners (the status light) read what was written.
  for (const c of closedIds) i.emit?.({ type: "task", id: c.id, change: "closed", system_id: c.systemId });
  return result;
}

/** What the press means on its pot: the care logs, the tasks it closes and its Activity line. */
async function pressCare(
  tx: Tx,
  nodeId: string,
  pressAt: Date,
  closedIds: { id: string; systemId: string }[],
): Promise<ButtonResult> {
  const bound = (await tx.execute(sql`
      SELECT b.target_id, b.role FROM binding b
      WHERE b.node_id = ${nodeId} AND b.target_type = 'system' AND b.valid_to IS NULL
        AND b.role IN ('soil_moisture', 'level_pot')
      ORDER BY b.valid_from DESC
      LIMIT 1`)) as unknown as { target_id: string; role: string }[];
  const b = bound[0];
  if (!b) return "refused";
  const ctx = await potContext(tx, b.target_id, nodeId, b.role);
  // Only from an attached battery node on a passive pot; anything else keeps the event and does nothing.
  if (!ctx || !POT_ROLES.includes(b.role)) return "refused";
  const systemId = b.target_id;
  const kinds = buttonKinds(ctx.potType, ctx.node.button ?? "nothing");
  if (kinds.length === 0) return "nothing";

  // activity.actor_id is a uuid and node ids aren't: the node is named in the label and in the data.
  const actor = { type: "automation" as const, id: null, label: ctx.node.name ?? nodeId };
  return withActor(actor, async () => {
    // Serialises with a log of these kinds on this pot from the app or the assistant (addMaintenance takes the
    // same row lock), so a press and an app log at the same moment see each other.
    await tx.execute(sql`SELECT id FROM system WHERE id = ${systemId} FOR UPDATE`);
    const target = await scopeTarget(tx, { type: "system", id: systemId });
    // Each kind of the press on its own: a kind logged in the last 10 min (or after the press) is skipped; the
    // press is ignored only when every kind is.
    const covered: { kind: string; last: Date }[] = [];
    for (const kind of kinds) {
      const last = await lastPotLog(tx, systemId, kind);
      if (last && last.getTime() >= pressAt.getTime() - PRESS_DEDUPE_MS) covered.push({ kind, last });
    }
    if (covered.length === kinds.length) {
      const last = new Date(Math.max(...covered.map((c) => c.last.getTime())));
      const newer = last.getTime() > pressAt.getTime();
      await record(tx, {
        action: "node.button",
        ...target,
        data: {
          result: "ignored",
          reason: newer ? "newer_log" : "recent_log",
          minutes_ago: Math.max(0, Math.round((pressAt.getTime() - last.getTime()) / 60_000)),
          kinds,
          at: pressAt.toISOString(),
          node_id: nodeId,
        },
      });
      return "ignored";
    }
    const skipped = covered.map((c) => c.kind);
    const logKinds = kinds.filter((k) => !skipped.includes(k));
    const taskIds: string[] = [];
    const closedKinds: string[] = [];
    for (const kind of logKinds) {
      const m = await addMaintenance(
        tx,
        {
          scope_type: "system",
          scope_id: systemId,
          kind: kind as Exclude<CareKind, "reading">,
          at: pressAt.toISOString(),
          // Where it came from, kept on the log (the input type lists only the measured fields).
          data: {
            via: "button",
            node_id: nodeId,
            ...(kind === "check" && { what: "pests_health" }),
          } as MaintenanceInput["data"],
        },
        { quiet: true, source: "node" },
      );
      // A buffered press completes only what was open before it (a short grace: the same wake's reading may
      // have been processed first), with the press time as done.
      const done = await tx
        .update(task)
        .set({ state: "done", doneAt: pressAt, closedBy: "grower", maintenanceId: m.id })
        .where(
          and(
            eq(task.scopeType, "system"),
            eq(task.scopeId, systemId),
            eq(task.kind, kind),
            eq(task.source, "reading"),
            inArray(task.state, ["open", "snoozed"]),
            lt(task.createdAt, new Date(pressAt.getTime() + PRESS_GRACE_MS)),
          ),
        )
        .returning({ id: task.id });
      if (done.length > 0) closedKinds.push(kind);
      for (const d of done) {
        taskIds.push(d.id);
        closedIds.push({ id: d.id, systemId });
      }
    }
    await record(tx, {
      action: "node.button",
      ...target,
      data: {
        result: "logged",
        kinds: logKinds,
        ...(skipped.length > 0 && { skipped }),
        task_ids: taskIds,
        closed_kinds: closedKinds,
        at: pressAt.toISOString(),
        node_id: nodeId,
      },
    });
    return "logged";
  });
}
