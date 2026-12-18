import { isRiskyEntity } from "@rhizel/protocol";
import {
  covers,
  entityWords,
  type NodeAdopt,
  type NodeBindings,
  PASSIVE_POT_TYPES,
  type PotSettings,
  type PotType,
  portFitsPotType,
} from "@rhizel/shared";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { record } from "../activity/record.js";
import { clockNow } from "../clock.js";
import type { Config } from "../config.js";
import type { Executor } from "../db/client.js";
import { binding, commissioning, entity, node, rack, reservoir, system } from "../db/schema.js";
import { ConflictError, NotFoundError } from "../errors.js";
import { listTargets, targetView } from "../notify/channels.js";
import { listDevices } from "../notify/push.js";
import { publishConfig, republishRackMasters } from "./config.js";
import { nodeCopyOf, POT_WORDS, refColumns, resolveTemplate } from "./potView.js";
import type { NodesRuntime } from "./runtime.js";
import { nodeRef } from "./service.js";
import { assertFits } from "./templates.js";

export const POT_FLOAT_ROLE = "A pot float can't be a safety level";

/** WS-ALR-05: at least one tested destination receiving Urgent alerts. */
export async function isPushReady(db: Executor, config: Config): Promise<boolean> {
  const targets = (await listTargets(db)).map(targetView);
  const devices = await listDevices(db);
  const services = config.appriseUrl ? targets.filter((t) => t.enabled) : [];
  return [...services, ...devices].some((d) => Boolean(d.status.ok_at) && covers(d.topics, "urgent"));
}

const POT_TYPES_MIXED = "A pot node's sensors go on pots of one type";

/**
 * The pot type the bindings put a node on: that of the passive pots among `sysIds` (other systems it also reads
 * don't count). Pots of two types are refused: the node's ports and template fit one.
 */
async function bindingsPotType(tx: Executor, sysIds: string[]): Promise<PotType | null> {
  if (sysIds.length === 0) return null;
  const rows = await tx.select({ type: system.type }).from(system).where(inArray(system.id, sysIds));
  const types = [
    ...new Set(rows.map((r) => r.type).filter((t) => (PASSIVE_POT_TYPES as readonly string[]).includes(t))),
  ];
  if (types.length > 1) throw new ConflictError(POT_TYPES_MIXED);
  return (types[0] as PotType | undefined) ?? null;
}

async function applyAdoptOrBindings(
  tx: Executor,
  rt: NodesRuntime,
  config: Config,
  id: string,
  input: NodeAdopt | NodeBindings,
  tz: string,
  action: "node.adopt" | "node.bindings",
): Promise<void> {
  const [r] = await tx.select().from(node).where(eq(node.id, id)).for("update");
  if (!r || r.status === "removed") throw new NotFoundError("No such node");
  if (!r.lastMeta) throw new ConflictError("Wait until the node has connected once");

  const ents = await tx
    .select()
    .from(entity)
    .where(and(eq(entity.nodeId, id), isNull(entity.goneAt)));
  const entMap = new Map(ents.map((e) => [e.entityId, e]));

  const seenEntities = new Set<string>();
  for (const b of input.bindings) {
    if (!entMap.has(b.entity_id)) throw new ConflictError(`Unknown sensor ${entityWords(b.entity_id)} on this node`);
    if (seenEntities.has(b.entity_id))
      throw new ConflictError(`The ${entityWords(b.entity_id)} sensor is assigned twice`);
    seenEntities.add(b.entity_id);
    // WS-DET-04: a pot node moves no water, so its float only says "the pot needs water", never a safety level.
    if (b.entity_id === "level_pot" && (b.role === "level_low" || b.role === "level_critical"))
      throw new ConflictError(POT_FLOAT_ROLE);
  }

  // WS-ALR-05: binding a risky entity (leak / pump / water_mover) requires a tested Urgent notification channel.
  const bindsRisky = input.bindings.some((b) => {
    const e = entMap.get(b.entity_id)!;
    return isRiskyEntity({ kind: e.kind, class: e.class ?? undefined });
  });
  if (bindsRisky && !(await isPushReady(tx, config))) {
    throw new ConflictError(
      "Set up and test an Urgent notification channel first before assigning leak or pump sensors",
    );
  }

  if (input.rack_id !== undefined && input.rack_id !== null) {
    const [rk] = await tx.select({ id: rack.id }).from(rack).where(eq(rack.id, input.rack_id));
    if (!rk) throw new NotFoundError("No such rack");
  }

  // Validate all targets exist and enforce simulated <-> test-system fence (lifted only by RHIZEL_DEV_SIM_NODES).
  const fenced = r.simulated && !config.devSimNodes;
  const sysIds = [...new Set(input.bindings.filter((b) => b.target_type === "system").map((b) => b.target_id))];
  const resIds = [...new Set(input.bindings.filter((b) => b.target_type === "reservoir").map((b) => b.target_id))];
  const rackIds = [...new Set(input.bindings.filter((b) => b.target_type === "rack").map((b) => b.target_id))];

  const sysMap = new Map<string, { id: string; isTest: boolean }>();
  if (sysIds.length) {
    const rows = await tx
      .select({ id: system.id, isTest: system.isTest, status: system.status })
      .from(system)
      .where(inArray(system.id, sysIds));
    for (const s of rows) if (s.status !== "retired") sysMap.set(s.id, s);
    for (const sid of sysIds) {
      const s = sysMap.get(sid);
      if (!s) throw new NotFoundError("No such system");
      if (fenced && !s.isTest) throw new ConflictError("Simulated nodes attach only to test systems");
    }
  }
  if (resIds.length) {
    const rows = await tx
      .select({
        id: reservoir.id,
        systemId: reservoir.systemId,
        isTest: system.isTest,
        status: system.status,
      })
      .from(reservoir)
      .leftJoin(system, eq(system.id, reservoir.systemId))
      .where(inArray(reservoir.id, resIds));
    const resMap = new Map(rows.map((x) => [x.id, x]));
    for (const rid of resIds) {
      const res = resMap.get(rid);
      if (!res || res.status === "retired") throw new NotFoundError("No such reservoir");
      if (fenced && !res.isTest) throw new ConflictError("Simulated nodes attach only to test systems");
    }
  }
  if (rackIds.length) {
    const rows = await tx.select({ id: rack.id }).from(rack).where(inArray(rack.id, rackIds));
    const found = new Set(rows.map((x) => x.id));
    for (const rid of rackIds) if (!found.has(rid)) throw new NotFoundError("No such rack");
  }

  // A pot node's template or own settings (MG): checked against the pot before anything changes or is sent.
  const potInput = "template" in input || "pot" in input ? (input as NodeAdopt) : null;
  let pot: { settings: PotSettings; ref: ReturnType<typeof refColumns> } | null = null;
  if (potInput && (potInput.template !== undefined || potInput.pot !== undefined)) {
    if (r.power !== "battery") throw new ConflictError("Only battery nodes take a template");
    const template = potInput.template ? await resolveTemplate(tx, potInput.template) : null;
    if (potInput.template && !template) throw new NotFoundError("No such template");
    const settings = potInput.pot ?? (template ? nodeCopyOf(template) : null);
    if (settings) {
      const potType = await bindingsPotType(tx, sysIds);
      if (template) assertFits(template, potType);
      else if (!potType)
        throw new ConflictError(
          "Pot settings go on a node attached to a soil, hydroculture, Kratky or water culture pot",
        );
      for (const side of ["a", "b"] as const)
        if (!portFitsPotType(settings.ports[side], potType!))
          throw new ConflictError(`This port doesn't fit a ${POT_WORDS[potType!]} pot`);
      pot = { settings, ref: refColumns(potInput.pot ? null : (potInput.template ?? null)) };
    }
  }
  // Ports the node already has (set while it was on no pot or on another pot type) must fit the pot it goes on.
  if (!pot && r.potPorts && sysIds.length) {
    const potType = await bindingsPotType(tx, sysIds);
    if (potType)
      for (const side of ["a", "b"] as const)
        if (!portFitsPotType(r.potPorts[side], potType))
          throw new ConflictError(`This port doesn't fit a ${POT_WORDS[potType]} pot`);
  }

  const now = clockNow();
  const existingOpen = await tx
    .select()
    .from(binding)
    .where(and(eq(binding.nodeId, id), isNull(binding.validTo)));
  const existingByEntity = new Map(existingOpen.map((b) => [b.entityId, b]));

  const desiredMap = new Map(input.bindings.map((b) => [b.entity_id, b]));

  // Close bindings that were removed or changed.
  for (const old of existingOpen) {
    const next = desiredMap.get(old.entityId);
    const unchanged =
      next && next.target_type === old.targetType && next.target_id === old.targetId && next.role === old.role;
    if (!unchanged) {
      await tx.update(binding).set({ validTo: now }).where(eq(binding.id, old.id));
    }
  }

  // Insert new or changed bindings, closing any conflicting binding on the same (target_type, target_id, role).
  const toInsert: (typeof binding.$inferInsert)[] = [];
  for (const next of input.bindings) {
    const old = existingByEntity.get(next.entity_id);
    const unchanged =
      old && next.target_type === old.targetType && next.target_id === old.targetId && next.role === old.role;
    if (unchanged) continue;

    await tx
      .update(binding)
      .set({ validTo: now })
      .where(
        and(
          eq(binding.targetType, next.target_type),
          eq(binding.targetId, next.target_id),
          eq(binding.role, next.role),
          isNull(binding.validTo),
        ),
      );
    toInsert.push({
      nodeId: id,
      entityId: next.entity_id,
      targetType: next.target_type,
      targetId: next.target_id,
      role: next.role,
      validFrom: now,
    });
  }
  if (toInsert.length > 0) await tx.insert(binding).values(toInsert);

  const nextName = input.name ?? r.name;
  const nextRackId = input.rack_id !== undefined ? input.rack_id : r.rackId;
  await tx
    .update(node)
    .set({
      status: "attached",
      name: nextName,
      rackId: nextRackId,
      ...(pot && {
        potPorts: pot.settings.ports,
        potTrigger: pot.settings.trigger,
        potButton: pot.settings.button,
        lightConfig: pot.settings.light,
        ...pot.ref,
      }),
    })
    .where(eq(node.id, id));

  await publishConfig(tx, rt, id, tz, pot ? { reportS: pot.settings.report_s } : {});
  if (nextRackId !== r.rackId) {
    await republishRackMasters(tx, rt, [r.rackId, nextRackId], tz, id);
  }
  await record(tx, {
    action,
    target: nodeRef({ id, name: nextName }),
    data: {
      rack_id: nextRackId,
      entities: input.bindings.map((b) => b.entity_id),
    },
  });
}

export function adoptNode(
  tx: Executor,
  rt: NodesRuntime,
  config: Config,
  id: string,
  input: NodeAdopt,
  tz: string,
): Promise<void> {
  return applyAdoptOrBindings(tx, rt, config, id, input, tz, "node.adopt");
}

export function updateNodeBindings(
  tx: Executor,
  rt: NodesRuntime,
  config: Config,
  id: string,
  input: NodeBindings,
  tz: string,
): Promise<void> {
  return applyAdoptOrBindings(tx, rt, config, id, input, tz, "node.bindings");
}

/** WS-VER-01b: records verified_at on triggered open bindings + sensor_checklist commissioning row. */
export async function verifyBindings(tx: Executor, id: string, entities: string[]): Promise<{ verified: string[] }> {
  const [r] = await tx.select().from(node).where(eq(node.id, id)).for("update");
  if (!r || r.status === "removed") throw new NotFoundError("No such node");

  const open = await tx
    .select()
    .from(binding)
    .where(and(eq(binding.nodeId, id), inArray(binding.entityId, entities), isNull(binding.validTo)));
  if (open.length === 0) throw new ConflictError("No matching assigned sensors to check");

  const now = clockNow();
  const verifiedIds = open.map((b) => b.entityId);
  await tx
    .update(binding)
    .set({ verifiedAt: now })
    .where(
      inArray(
        binding.id,
        open.map((b) => b.id),
      ),
    );
  await tx.insert(commissioning).values({
    nodeId: id,
    kind: "sensor_checklist",
    passedAt: now,
    data: { entities: verifiedIds },
  });
  await record(tx, {
    action: "node.verify",
    target: nodeRef(r),
    data: { entities: verifiedIds },
  });
  return { verified: verifiedIds };
}
