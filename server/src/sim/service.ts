import { randomBytes } from "node:crypto";
import { topic } from "@rhizel/protocol";
import type { PotType, SimKind } from "@rhizel/shared";
import { eq } from "drizzle-orm";
import { record } from "../activity/record.js";
import type { Db, Tx } from "../db/client.js";
import {
  binding,
  calibration,
  commissioning,
  entity,
  node,
  nodeConfig,
  nodeEvent,
  safetyTest,
  sample,
  sample1h,
  sample5m,
} from "../db/schema.js";
import { HttpError, NotFoundError } from "../errors.js";
import { makeNodePassword } from "../ingest/password.js";
import { publishConfig, republishRackMasters } from "../nodes/config.js";
import { type NodesRuntime, withHeldPublishes } from "../nodes/runtime.js";
import { nodeRef } from "../nodes/service.js";
import { deleteOwnedPhotos, removePhotoFiles } from "../photos/store.js";
import { instanceId } from "../settings/service.js";
import { initialState, potTypeOf, type SimState, simMeta } from "./models.js";
import type { SimRunner, SimSafetyTrigger } from "./runner.js";

export type SimView = {
  id: string;
  kind: SimKind;
  /** Pot nodes: the pot type it simulates. */
  pot_type?: PotType;
  running: boolean;
  entities: string[];
  overrides: SimState["overrides"];
  drift: SimState["drift"];
  offline_until: string | null;
};

const view = (id: string, s: SimState, running: boolean): SimView => ({
  id,
  kind: s.kind,
  ...(s.kind === "pot" && { pot_type: potTypeOf(s) }),
  running,
  entities: simMeta(id, s).entities.map((e) => e.id),
  overrides: s.overrides,
  drift: s.drift,
  offline_until: s.offline_until ? new Date(s.offline_until).toISOString() : null,
});

export async function listSims(db: Db, runner: SimRunner): Promise<SimView[]> {
  const rows = await db.select().from(node).where(eq(node.simulated, true)).orderBy(node.createdAt);
  return rows.map((r) => view(r.id, r.sim as SimState, runner.running(r.id)));
}

async function simRow(db: Db, id: string) {
  const [r] = await db.select().from(node).where(eq(node.id, id));
  if (!r?.simulated || !r.sim) throw new NotFoundError("No such simulated node");
  return r;
}

/** A simulated unit, pot, rack, or bus_member node with a real broker login, started at once (design §7). */
export async function createSim(
  db: Db,
  rt: NodesRuntime,
  runner: SimRunner,
  kind: SimKind,
  tz: string,
  potType?: PotType,
) {
  const prefix = kind === "bus_member" ? "circ" : kind;
  const role = kind === "bus_member" ? "circulator" : kind;
  const id = `rz-${prefix}-${randomBytes(3).toString("hex")}`;
  const password = makeNodePassword();
  const state = initialState(kind, password, new Date(), potType);
  await rt.broker.createNode(id, password, { simulatedBy: await instanceId(db) });
  await withHeldPublishes(db, rt, async (tx, held) => {
    await tx.insert(node).values({
      id,
      role,
      simulated: true,
      sim: state,
      power: kind === "pot" ? "battery" : "usb",
      credential: "app",
      credentialAt: new Date(),
    });
    await record(tx, {
      action: "sim.create",
      target: nodeRef({ id, name: null }),
      data: { kind, ...(kind === "pot" && { pot_type: state.pot_type }) },
    });
    await publishConfig(tx, held, id, tz);
  });
  await runner.start(id);
  return view(id, state, runner.running(id));
}

/** Stops it, clears what it left on the broker, and deletes its login and every row (design §7). */
export async function removeSim(db: Db, rt: NodesRuntime, runner: SimRunner, id: string, tz: string, photoDir: string) {
  const r = await simRow(db, id);
  await runner.stop(id);
  await runner.clearRetained(id).catch(() => {});
  await rt.publish(topic.configDesired(id), "", { retain: true });
  if (await rt.broker.getClient(id)) await rt.broker.deleteNode(id);
  const removeAll = async (tx: Tx, held: NodesRuntime) => {
    // Held first: a reading the ingest is writing right now lands before this deletes it, or waits and is dropped.
    await tx.select({ id: node.id }).from(node).where(eq(node.id, id)).for("update");
    for (const t of [sample, sample5m, sample1h]) await tx.delete(t).where(eq(t.nodeId, id));
    await tx.delete(nodeEvent).where(eq(nodeEvent.nodeId, id));
    await tx.delete(nodeConfig).where(eq(nodeConfig.nodeId, id));
    await tx.delete(calibration).where(eq(calibration.nodeId, id));
    await tx.delete(safetyTest).where(eq(safetyTest.nodeId, id));
    await tx.delete(commissioning).where(eq(commissioning.nodeId, id));
    await tx.delete(binding).where(eq(binding.nodeId, id));
    await tx.delete(entity).where(eq(entity.nodeId, id));
    const files = await deleteOwnedPhotos(tx, "node", [id]);
    await tx.delete(node).where(eq(node.id, id));
    // The rack's masters stop listing it in `rack_peers`.
    if (r.rackId) await republishRackMasters(tx, held, [r.rackId], tz, id);
    await record(tx, { action: "sim.remove", target: nodeRef(r) });
    return files;
  };
  await withHeldPublishes(db, rt, removeAll, { committed: (files) => removePhotoFiles(photoDir, files) });
}

export type Fault =
  | { action: "set"; entity: string; value: number | boolean; for_s?: number; quality?: string }
  | { action: "drift"; entity: string; per_hour: number }
  | { action: "drop"; entity: string; for_s?: number }
  | { action: "offline"; for_s?: number }
  | { action: "online" }
  | { action: "wake" }
  | { action: "press" }
  | { action: "raw"; suffix: string; payload: string }
  | { action: "reset" };

/** Long enough to mean "until reset" (the runner wakes before Node's timer limit and checks again). */
const FOREVER_S = 30 * 86_400;

/** What the fault script did, in words for Activity. */
function describe(f: Fault): string {
  const span = (s?: number) => (s ? ` for ${s >= 3600 ? `${s / 3600} h` : `${Math.round(s / 60)} min`}` : "");
  switch (f.action) {
    case "set":
      return `${f.entity} set to ${f.value}${f.quality ? ` (${f.quality})` : ""}${span(f.for_s)}`;
    case "drift":
      return `${f.entity} drifts ${f.per_hour} per hour`;
    case "drop":
      return `${f.entity} silent${span(f.for_s)}`;
    case "offline":
      return `offline${span(f.for_s)}`;
    case "online":
      return "back online";
    case "wake":
      return "woken";
    case "press":
      return "button pressed";
    case "raw":
      return `sent a raw message on ${f.suffix}`;
    case "reset":
      return "faults cleared";
  }
}

export async function injectFault(db: Db, runner: SimRunner, id: string, f: Fault): Promise<SimView> {
  const r = await simRow(db, id);
  const state = r.sim as SimState;
  if ("entity" in f && !simMeta(id, state).entities.some((e) => e.id === f.entity))
    throw new HttpError(400, "invalid_input", `This node has no ${f.entity}`);
  const until = (s?: number) => Date.now() + (s ?? FOREVER_S) * 1000;
  let next = state;
  if (f.action === "raw") await runner.raw(id, f.suffix, f.payload);
  else if (f.action === "wake") await runner.wake(id);
  else if (f.action === "press") {
    if (state.kind !== "pot") throw new HttpError(400, "invalid_input", "Only a pot node has a button");
    if (!runner.running(id)) throw new HttpError(409, "conflict", "This node isn't running");
    await runner.press(id);
  } else
    next = await runner.mutate(id, (s) => {
      const o = { ...s, overrides: { ...s.overrides }, drift: { ...s.drift } };
      if (f.action === "set")
        o.overrides[f.entity] = { value: f.value, until: until(f.for_s), ...(f.quality && { quality: f.quality }) };
      if (f.action === "drift") o.drift[f.entity] = f.per_hour;
      if (f.action === "drop") o.overrides[f.entity] = { drop: true, until: until(f.for_s) };
      if (f.action === "offline") o.offline_until = until(f.for_s);
      if (f.action === "online") delete o.offline_until;
      if (f.action === "reset") {
        o.overrides = {};
        o.drift = {};
        delete o.offline_until;
      }
      return o;
    });
  await db.transaction((tx) =>
    record(tx, { action: "sim.inject", target: nodeRef(r), data: { what: describe(f), fault: f } }),
  );
  return view(id, next, runner.running(id));
}

export async function injectSafetyFault(
  db: Db,
  runner: SimRunner,
  id: string,
  trig: SimSafetyTrigger,
): Promise<SimView> {
  const r = await simRow(db, id);
  const state = r.sim as SimState;
  if (state.kind !== "rack" && state.kind !== "bus_member") {
    throw new HttpError(400, "invalid_input", "Safety fault triggers are only for simulated rack or bus_member nodes");
  }
  if ("entity" in trig && !simMeta(id, state).entities.some((e) => e.id === trig.entity && e.class === "leak")) {
    throw new HttpError(400, "invalid_input", `This node has no leak probe ${trig.entity}`);
  }
  const next = await runner.triggerSafety(id, trig);
  await db.transaction((tx) =>
    record(tx, {
      action: "sim.inject",
      target: nodeRef(r),
      data: { what: `safety ${trig.action}${"entity" in trig ? ` ${trig.entity}` : ""}`, fault: trig },
    }),
  );
  return view(id, next, runner.running(id));
}
