import { CalibrationDoneDataSchema } from "@rhizel/protocol";
import {
  type CalibrateRequest,
  type CalibrationKind,
  type CalibrationView,
  calibrationKind,
  entityWords,
  type PenMismatchHint,
  PROBE_SLOPE_MIN,
  type ReadingInput,
} from "@rhizel/shared";
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { record } from "../activity/record.js";
import { clockNow } from "../clock.js";
import type { Db, Executor } from "../db/client.js";
import { binding, calibration, careRule, entity, maintenance, node, reservoir, sample } from "../db/schema.js";
import { ConflictError, NotFoundError } from "../errors.js";
import { type AlertChange, type AlertRow, syncAlert } from "../rules/alerts.js";
import { isTestNode, testNodeSql } from "../sim/testData.js";
import { chemFreshWindowMs } from "./offline.js";
import { sendCommand } from "./rpc.js";
import type { NodesRuntime } from "./runtime.js";
import { nodeRef } from "./service.js";

const CALIBRATION_CMD: Record<CalibrationKind, "calibrate_ph" | "calibrate_ec" | "calibrate_moisture"> = {
  ph: "calibrate_ph",
  ec: "calibrate_ec",
  moisture: "calibrate_moisture",
};

const CLOCK_FLOOR_MS = Date.UTC(2024, 0, 1);
const CLOCK_FUTURE_MS = 5 * 60_000;

function calibrationCmdFor(e: { entityId: string; class: string | null }) {
  const kind = calibrationKind({ id: e.entityId, class: e.class });
  return kind ? CALIBRATION_CMD[kind] : null;
}

const toView = (c: typeof calibration.$inferSelect): CalibrationView => ({
  id: c.id,
  node_id: c.nodeId,
  entity_id: c.entityId,
  time: c.time.toISOString(),
  points: c.points,
  slope_pct: c.slopePct ?? null,
  offset_mv: c.offsetMv ?? null,
  k_factor: c.kFactor ?? null,
});

export async function listCalibrations(db: Executor, nodeId: string): Promise<CalibrationView[]> {
  const [n] = await db.select({ id: node.id }).from(node).where(eq(node.id, nodeId));
  if (!n) throw new NotFoundError("No such node");
  const rows = await db
    .select()
    .from(calibration)
    .where(eq(calibration.nodeId, nodeId))
    .orderBy(desc(calibration.time))
    .limit(50);
  return rows.map(toView);
}

/**
 * Proxies one calibration wizard step (`start` | `capture` | `commit` | `cancel`) to the node over RPC.
 * On `commit`, persists the calibration record, closes probe alerts, evaluates `probe_slope_low`,
 * and logs a `calibrate` maintenance entry on the bound system (and clears any calibrate snooze).
 */
export async function runCalibrationStep(db: Db, rt: NodesRuntime, nodeId: string, input: CalibrateRequest) {
  const [n] = await db.select().from(node).where(eq(node.id, nodeId));
  if (!n || n.status === "removed") throw new NotFoundError("No such node");
  const [e] = await db
    .select()
    .from(entity)
    .where(and(eq(entity.nodeId, nodeId), eq(entity.entityId, input.entity_id), isNull(entity.goneAt)));
  if (!e) throw new NotFoundError("No such sensor on this node");

  const cmd = calibrationCmdFor(e);
  if (!cmd) throw new ConflictError("This sensor does not support calibration");

  let args: Record<string, unknown>;
  if (input.step === "capture") {
    if (cmd === "calibrate_ph") {
      if (input.buffer === undefined) throw new ConflictError("Buffer pH value is required");
      args = { step: "capture", buffer: input.buffer };
    } else if (cmd === "calibrate_ec") {
      if (input.standard_ms === undefined) throw new ConflictError("Standard mS/cm value is required");
      args = { step: "capture", standard_ms: input.standard_ms };
    } else {
      if (input.point === undefined) throw new ConflictError('Moisture point ("dry" or "wet") is required');
      args = { step: "capture", point: input.point };
    }
  } else {
    args = { step: input.step };
  }

  const data = await sendCommand(rt, db, nodeId, cmd, args);
  if (input.step !== "commit") {
    return { step: input.step, data, alertChanges: [] as { alert: AlertRow; change: AlertChange }[] };
  }

  const parsed = CalibrationDoneDataSchema.safeParse(data);
  const done = parsed.success ? parsed.data : {};
  const now = clockNow();
  const rawMs = done.ts ? done.ts * 1000 : null;
  const believableTs = rawMs !== null && rawMs >= CLOCK_FLOOR_MS && rawMs <= now.getTime() + CLOCK_FUTURE_MS;
  const calTime = believableTs ? new Date(rawMs) : now;
  const points = done.points ?? [];
  const slopePct = done.slope_pct ?? null;
  const offsetMv = done.offset_mv ?? null;
  const kFactor = done.k_factor ?? null;

  const alertChanges: { alert: AlertRow; change: AlertChange }[] = [];
  const saved = await db.transaction(async (tx) => {
    const [row] = await tx
      .insert(calibration)
      .values({
        nodeId,
        entityId: input.entity_id,
        time: calTime,
        points,
        slopePct,
        offsetMv,
        kFactor,
      })
      .returning();

    for (const kind of ["uncalibrated", "calibration_due", "pen_mismatch"] as const) {
      const ch = await syncAlert(tx, { scopeType: "node", scopeId: nodeId, kind, metric: input.entity_id }, null, now, {
        calibrated: true,
      });
      if (ch) alertChanges.push(ch);
    }

    if (cmd === "calibrate_ph" && slopePct !== null) {
      const ch = await syncAlert(
        tx,
        { scopeType: "node", scopeId: nodeId, kind: "probe_slope_low", metric: input.entity_id },
        slopePct < PROBE_SLOPE_MIN
          ? { severity: "warning", value: slopePct, limit: PROBE_SLOPE_MIN, test: await isTestNode(tx, nodeId) }
          : null,
        now,
        { slope_pct: slopePct },
      );
      if (ch) alertChanges.push(ch);
    }

    await record(tx, {
      action: "node.calibrate",
      target: nodeRef(n),
      data: {
        entity_id: input.entity_id,
        ...(slopePct !== null && { slope_pct: slopePct }),
        ...(offsetMv !== null && { offset_mv: offsetMv }),
        ...(kFactor !== null && { k_factor: kFactor }),
      },
    });

    const [b] = await tx
      .select({ targetType: binding.targetType, targetId: binding.targetId })
      .from(binding)
      .where(and(eq(binding.nodeId, nodeId), eq(binding.entityId, input.entity_id), isNull(binding.validTo)));
    let boundSystemId: string | null = null;
    if (b?.targetType === "system") boundSystemId = b.targetId;
    else if (b?.targetType === "reservoir") {
      const [res] = await tx
        .select({ systemId: reservoir.systemId })
        .from(reservoir)
        .where(eq(reservoir.id, b.targetId));
      boundSystemId = res?.systemId ?? null;
    }
    if (boundSystemId) {
      await tx.insert(maintenance).values({
        scopeType: "system",
        scopeId: boundSystemId,
        kind: "calibrate",
        time: now,
        note: `Calibrated ${entityWords(input.entity_id)} on ${n.name ?? nodeId}`,
        data: { node_id: nodeId, entity_id: input.entity_id, slope_pct: slopePct, k_factor: kFactor },
      });
      await tx
        .update(careRule)
        .set({ snoozedUntil: null })
        .where(
          and(eq(careRule.scopeType, "system"), eq(careRule.scopeId, boundSystemId), eq(careRule.kind, "calibrate")),
        );
    }

    return toView(row!);
  });

  return { step: "commit" as const, data, calibration: saved, alertChanges };
}

/**
 * FW-CHEM-06 pen-check: compares a hand pH/EC reading against any online bound node's fresh `q="ok"` value.
 * Opens `pen_mismatch` warning on disagreement (> 0.3 pH or > max(0.2, 15%) EC), closes it on agreement.
 * Never rewrites or offsets node readings.
 */
export async function checkPenMismatch(
  tx: Executor,
  scope: { type: string; id: string },
  input: Pick<ReadingInput, "ph" | "ec">,
  now = clockNow(),
): Promise<{ hints: PenMismatchHint[]; alertChanges: { alert: AlertRow; change: AlertChange }[] }> {
  if (scope.type !== "system") return { hints: [], alertChanges: [] };
  const checks: { metric: "ph" | "ec"; hand: number }[] = [];
  if (input.ph !== undefined) checks.push({ metric: "ph", hand: input.ph });
  if (input.ec !== undefined) checks.push({ metric: "ec", hand: input.ec });
  if (checks.length === 0) return { hints: [], alertChanges: [] };

  const hints: PenMismatchHint[] = [];
  const alertChanges: { alert: AlertRow; change: AlertChange }[] = [];
  for (const { metric, hand } of checks) {
    const boundNodes = (await tx.execute(sql`
      SELECT DISTINCT n.id, n.name, n.chem_s, ${testNodeSql("n")} AS test, b.entity_id
      FROM binding b
      JOIN node n ON n.id = b.node_id AND n.status = 'attached' AND n.conn = 'online'
      LEFT JOIN reservoir r ON b.target_type = 'reservoir' AND r.id = b.target_id
      WHERE b.valid_to IS NULL AND b.role = ${metric}
        AND (
          (b.target_type = 'system' AND b.target_id = ${scope.id}::uuid)
          OR (b.target_type = 'reservoir' AND r.system_id = ${scope.id}::uuid)
        )`)) as unknown as {
      id: string;
      name: string | null;
      chem_s: number | null;
      test: boolean;
      entity_id: string;
    }[];

    for (const bn of boundNodes) {
      const [latest] = await tx
        .select({ value: sample.value, quality: sample.quality, time: sample.time })
        .from(sample)
        .where(and(eq(sample.nodeId, bn.id), eq(sample.entityId, bn.entity_id)))
        .orderBy(desc(sample.time))
        .limit(1);
      if (latest?.quality !== "ok" || latest.value === null) continue;
      if (now.getTime() - latest.time.getTime() > chemFreshWindowMs(bn.chem_s)) continue;

      const nodeVal = latest.value;
      const diff = Math.abs(hand - nodeVal);
      const tolerance = metric === "ph" ? 0.3 : Math.max(0.2, 0.15 * hand);
      if (diff > tolerance) {
        const ch = await syncAlert(
          tx,
          { scopeType: "node", scopeId: bn.id, kind: "pen_mismatch", metric },
          { severity: "warning", value: nodeVal, limit: hand, test: bn.test },
          now,
          { hand, node: nodeVal },
        );
        if (ch) alertChanges.push(ch);
        hints.push({
          node_id: bn.id,
          node_name: bn.name,
          entity_id: bn.entity_id,
          metric,
          hand_value: hand,
          node_value: Math.round(nodeVal * 100) / 100,
        });
      } else {
        const ch = await syncAlert(tx, { scopeType: "node", scopeId: bn.id, kind: "pen_mismatch", metric }, null, now, {
          hand,
          node: nodeVal,
          agreed: true,
        });
        if (ch) alertChanges.push(ch);
      }
    }
  }
  return { hints, alertChanges };
}
