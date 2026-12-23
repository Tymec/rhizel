import { isDeepStrictEqual } from "node:util";
import { isRiskyEntity, topic } from "@rhizel/protocol";
import {
  type AttachRefusal,
  attachRefusal,
  makeSetupCode,
  type NodeAttach,
  type NodeCreatedView,
  type NodePotPatch,
  type NodeUpdate,
  PASSIVE_POT_TYPES,
  portFitsPotType,
} from "@rhizel/shared";
import { and, eq, isNull } from "drizzle-orm";
import { changes, record } from "../activity/record.js";
import { aliasChanges, aliasPatch } from "../aliases.js";
import { clockNow } from "../clock.js";
import type { Executor } from "../db/client.js";
import { binding, entity, node, nodeConfig, rack, reservoir, system } from "../db/schema.js";
import { ConflictError, HttpError, NotFoundError } from "../errors.js";
import { makeNodePassword } from "../ingest/password.js";
import { deleteOwnedPhotos } from "../photos/store.js";
import { bindableTarget } from "./attach.js";
import { isRackMaster, publishConfig, republishRackMasters, resendConfig, wantedReportS } from "./config.js";
import { nodePotType, POT_WORDS } from "./potView.js";
import type { NodesRuntime } from "./runtime.js";
import { attachedSystems, listNodes } from "./views.js";

type NodeRow = typeof node.$inferSelect;

const NO_BROKER = "The broker isn't set up";
export function requireRuntime(rt: NodesRuntime | null): NodesRuntime {
  if (!rt) throw new HttpError(503, "unavailable", NO_BROKER);
  return rt;
}

export const nodeRef = (r: Pick<NodeRow, "id" | "name">) => ({ type: "node", id: r.id, label: r.name ?? r.id });

/** The node, locked for this change; removed ones count as missing. */
export async function liveNode(tx: Executor, id: string): Promise<NodeRow> {
  const [r] = await tx.select().from(node).where(eq(node.id, id)).for("update");
  if (!r || r.status === "removed") throw new NotFoundError("No such node");
  return r;
}

/** Makes or resets the node's broker login; the password goes back to the caller only. */
async function makeLogin(rt: NodesRuntime, id: string): Promise<string> {
  const password = makeNodePassword();
  if (await rt.broker.getClient(id)) await rt.broker.setPassword(id, password);
  else await rt.broker.createNode(id, password);
  rt.missingLogins.delete(id);
  return password;
}

async function created(tx: Executor, rt: NodesRuntime, id: string, password: string): Promise<NodeCreatedView> {
  const item = (await listNodes(tx, rt.missingLogins, clockNow(), { removed: true })).find((n) => n.id === id)!;
  const { nodeHost, nodePort } = rt.config;
  return { node: item, password, setup_code: nodeHost ? makeSetupCode(nodeHost, nodePort, password) : null };
}

/** Add a node (pairing or a setup code): a login for its id. A removed id comes back with its history. */
export async function addNode(tx: Executor, rt: NodesRuntime, id: string, tz: string): Promise<NodeCreatedView> {
  const [old] = await tx.select().from(node).where(eq(node.id, id)).for("update");
  if (old && old.status !== "removed") throw new ConflictError("This node is already added");
  const role = /^rz-([a-z]+)-/.exec(id)![1]!;
  const now = clockNow();
  const fields = { status: "waiting", removedAt: null, credential: "app", credentialAt: now } as const;
  if (old) await tx.update(node).set(fields).where(eq(node.id, id));
  else await tx.insert(node).values({ id, role, ...fields });
  const password = await makeLogin(rt, id);
  await record(tx, { action: "node.add", target: nodeRef({ id, name: old?.name ?? null }) });
  // Retained: the node reads it the moment it connects (timezone, and its name if it had one).
  await publishConfig(tx, rt, id, tz);
  return created(tx, rt, id, password);
}

export async function newPassword(tx: Executor, rt: NodesRuntime, id: string, tz: string): Promise<NodeCreatedView> {
  const r = await liveNode(tx, id);
  // The server itself logs in as a simulated node, with the password it keeps.
  if (r.simulated) throw new ConflictError("A simulated node keeps its own login");
  const password = await makeLogin(rt, id);
  await tx.update(node).set({ credential: "app", credentialAt: clockNow() }).where(eq(node.id, id));
  await record(tx, { action: "node.password", target: nodeRef(r) });
  // A fresh broker (a restore onto a new host) has no retained config for it.
  await resendConfig(tx, rt, id, tz);
  return created(tx, rt, id, password);
}

async function closeBindings(tx: Executor, id: string, now: Date) {
  await tx
    .update(binding)
    .set({ validTo: now })
    .where(and(eq(binding.nodeId, id), isNull(binding.validTo)));
}

/**
 * Removing revokes the login and ends the bindings; samples, events and bindings stay as history. Its photos go:
 * returns their files, to remove once the transaction commits.
 */
export async function removeNode(tx: Executor, rt: NodesRuntime, id: string, tz?: string): Promise<string[]> {
  const r = await liveNode(tx, id);
  const now = clockNow();
  await closeBindings(tx, id, now);
  await tx.update(node).set({ status: "removed", removedAt: now }).where(eq(node.id, id));
  if (await rt.broker.getClient(id)) await rt.broker.deleteNode(id);
  rt.missingLogins.delete(id);
  // An empty retained message clears the config the node would otherwise get again.
  await rt.publish(topic.configDesired(id), "", { retain: true });
  if (r.rackId && tz) await republishRackMasters(tx, rt, [r.rackId], tz, id);
  const files = await deleteOwnedPhotos(tx, "node", [id]);
  await record(tx, { action: "node.remove", target: nodeRef(r) });
  return files;
}

/** Rename, rack placement, wake/chemistry intervals, TDS factor and status-light settings. */
export async function updateNode(tx: Executor, rt: NodesRuntime, id: string, patch: NodeUpdate, tz: string) {
  const r = await liveNode(tx, id);
  const pot: NodePotPatch = {
    ...(patch.pot_trigger !== undefined && { trigger: patch.pot_trigger }),
    ...(patch.pot_button !== undefined && { button: patch.pot_button }),
    ...(patch.pot_ports !== undefined && { ports: patch.pot_ports }),
  };
  if (Object.keys(pot).length > 0) await updateNodePot(tx, id, pot);
  if (patch.report_s !== undefined && r.power !== "battery") throw new ConflictError("Only battery nodes sleep");
  if (patch.rack_id !== undefined && patch.rack_id !== null) {
    const [rk] = await tx.select({ id: rack.id }).from(rack).where(eq(rack.id, patch.rack_id));
    if (!rk) throw new NotFoundError("No such rack");
  }
  const [cfg] = await tx.select().from(nodeConfig).where(eq(nodeConfig.nodeId, id));
  const wanted = wantedReportS(r, cfg?.desired);
  const rename = patch.name !== undefined && patch.name !== r.name;
  const rewake = patch.report_s !== undefined && patch.report_s !== wanted;
  const rackChanged = patch.rack_id !== undefined && patch.rack_id !== r.rackId;
  const chemChanged = patch.chem_s !== undefined && patch.chem_s !== r.chemS;
  const tdsChanged = patch.tds_factor !== undefined && patch.tds_factor !== r.tdsFactor;
  const lightChanged =
    patch.light_config !== undefined && JSON.stringify(patch.light_config) !== JSON.stringify(r.lightConfig);
  const aliases = aliasPatch(r.aliases, patch.aliases, patch.name ?? r.name);
  const aliasDiff = aliasChanges(r.aliases, aliases);
  if (!rename && !rewake && !rackChanged && !chemChanged && !tdsChanged && !lightChanged && !aliasDiff) return;

  const set: Partial<typeof node.$inferInsert> = {};
  if (rename) set.name = patch.name;
  if (aliasDiff) set.aliases = aliases;
  if (rackChanged) set.rackId = patch.rack_id;
  if (chemChanged) set.chemS = patch.chem_s;
  if (tdsChanged) set.tdsFactor = patch.tds_factor;
  if (lightChanged) set.lightConfig = patch.light_config;
  if (Object.keys(set).length > 0) await tx.update(node).set(set).where(eq(node.id, id));

  await record(tx, {
    action: "node.update",
    target: nodeRef({ id, name: rename ? patch.name! : r.name }),
    data: {
      ...(rename && { name: [r.name, patch.name] }),
      ...(aliasDiff && { aliases: aliasDiff.aliases }),
      ...(rewake && { report_s: patch.report_s, was: wanted }),
      ...(rackChanged && { rack_id: patch.rack_id }),
      ...(chemChanged && { chem_s: patch.chem_s }),
      ...(tdsChanged && { tds_factor: patch.tds_factor }),
      ...(lightChanged && { light_config: patch.light_config }),
    },
  });
  if (rename || rewake || chemChanged || tdsChanged || lightChanged || (rackChanged && isRackMaster(r))) {
    await publishConfig(tx, rt, id, tz, { reportS: patch.report_s });
  }
  if (rackChanged) {
    await republishRackMasters(tx, rt, [r.rackId, patch.rack_id], tz, id);
  }
}

/**
 * A pot node's own settings: what a reading makes due, what the button does, what is on its ports. The button
 * applies at once (the server decides what a press means). The node's template reference stays; the node then
 * counts as edited while its copy differs.
 */
export async function updateNodePot(tx: Executor, id: string, patch: NodePotPatch): Promise<void> {
  const r = await liveNode(tx, id);
  if (r.power !== "battery") throw new ConflictError("Only battery nodes have pot settings");
  if (patch.ports) {
    const type = await nodePotType(tx, id);
    const ports = patch.ports;
    if (type) {
      for (const side of ["a", "b"] as const)
        if (!portFitsPotType(ports[side], type))
          throw new ConflictError(`This port doesn't fit a ${POT_WORDS[type]} pot`);
    } else if (!PASSIVE_POT_TYPES.some((t) => portFitsPotType(ports.a, t) && portFitsPotType(ports.b, t))) {
      // On no pot yet: they must fit some pot; adopting checks them against the one it goes on.
      throw new ConflictError("These ports don't fit any one pot");
    }
  }
  const before = { trigger: r.potTrigger, button: r.potButton, ports: r.potPorts };
  const after = {
    trigger: patch.trigger ?? r.potTrigger,
    button: patch.button ?? r.potButton,
    ports: patch.ports ?? r.potPorts,
  };
  if (isDeepStrictEqual(before, after)) return;
  await tx
    .update(node)
    .set({ potTrigger: after.trigger, potButton: after.button, potPorts: after.ports })
    .where(eq(node.id, id));
  await record(tx, {
    action: "node.pot",
    target: nodeRef(r),
    data: { changes: changes(before, after, ["trigger", "button", "ports"]) },
  });
}

const ATTACH_REFUSED: Record<AttachRefusal, string> = {
  test_only: "Simulated nodes attach only to test systems",
  no_water: "This system has no water to measure",
};

/**
 * Attach only (design §6): the node's known sensors bind to the system (its reservoir for water things). A node
 * with a leak sensor or a water mover needs the full M5 setup; simulated nodes attach only to test systems, unless
 * `simOnAnySystem` (the development-only RHIZEL_DEV_SIM_NODES flag).
 */
export async function attachNode(
  tx: Executor,
  rt: NodesRuntime,
  id: string,
  input: NodeAttach,
  tz: string,
  opts: { simOnAnySystem?: boolean } = {},
) {
  const r = await liveNode(tx, id);
  if (!r.lastMeta) throw new ConflictError("Wait until the node has connected once");
  const ents = await tx.select().from(entity).where(eq(entity.nodeId, id));
  const live = ents.filter((e) => !e.goneAt);
  if (live.some((e) => isRiskyEntity({ kind: e.kind, class: e.class ?? undefined })))
    throw new ConflictError("This node has a leak sensor or water mover. Use the full setup wizard");
  const [sys] = await tx.select().from(system).where(eq(system.id, input.system_id));
  if (!sys || sys.status === "retired") throw new NotFoundError("No such system");
  const [res] = await tx.select({ id: reservoir.id }).from(reservoir).where(eq(reservoir.systemId, sys.id));
  const refusal = attachRefusal(
    { simulated: r.simulated, classes: live.map((e) => e.class) },
    { isTest: sys.isTest, hasReservoir: Boolean(res) },
    opts,
  );
  if (refusal) throw new ConflictError(ATTACH_REFUSED[refusal]);

  const now = clockNow();
  await closeBindings(tx, id, now);
  const rows = live.flatMap((e) => {
    const t = bindableTarget(e, Boolean(res));
    if (!t) return [];
    return [
      {
        nodeId: id,
        entityId: e.entityId,
        targetType: t.type,
        targetId: t.type === "reservoir" ? res!.id : sys.id,
        role: t.role,
        validFrom: now,
      },
    ];
  });
  if (rows.length) await tx.insert(binding).values(rows);
  const name = input.name ?? r.name;
  await tx.update(node).set({ status: "attached", name }).where(eq(node.id, id));
  if (name !== r.name) await publishConfig(tx, rt, id, tz);
  await record(tx, {
    action: "node.attach",
    target: nodeRef({ id, name }),
    placeId: sys.locationId,
    data: { system: { id: sys.id, name: sys.name }, entities: rows.map((x) => x.entityId) },
  });
}

export async function detachNode(tx: Executor, id: string): Promise<void> {
  const r = await liveNode(tx, id);
  const sys = (await attachedSystems(tx, [id])).get(id);
  await closeBindings(tx, id, clockNow());
  await tx.update(node).set({ status: "waiting" }).where(eq(node.id, id));
  await record(tx, { action: "node.detach", target: nodeRef(r), data: sys ? { system: sys } : {} });
}

/** "Clear" on the bad-messages box: a view reset, not a change to the grower's data. */
export async function clearBad(tx: Executor, id: string): Promise<void> {
  await liveNode(tx, id);
  await tx.update(node).set({ badCount: 0, badLast: null }).where(eq(node.id, id));
}
