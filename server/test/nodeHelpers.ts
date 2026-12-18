import type { Meta } from "@rhizel/protocol";
import type { PotType, Trigger } from "@rhizel/shared";
import { and, eq, isNull } from "drizzle-orm";
import { binding, node } from "../src/db/schema.js";
import { applyMeta } from "../src/nodes/meta.js";
import { careApi } from "./careHelpers.js";
import type { TestApp } from "./helpers.js";

/** A unit node's meta (03 + contract change 3). */
export const unitMeta = (id: string): Meta => ({
  v: 1,
  id,
  role: "unit",
  fw: "0.1.0",
  hw: "esp32-s3-mini-1",
  entities: [
    { id: "ph", kind: "sensor", class: "ph" },
    { id: "ec", kind: "sensor", class: "ec", unit: "mS/cm" },
    { id: "water_temp", kind: "sensor", class: "temperature", unit: "°C" },
    { id: "level_low", kind: "binary_sensor", class: "water_level" },
    { id: "level_critical", kind: "binary_sensor", class: "water_level" },
  ],
});

/** A battery pot node, soil preset. */
export const potMeta = (id: string): Meta => ({
  v: 1,
  id,
  role: "pot",
  power: "battery",
  report_s: 10_800,
  entities: [
    { id: "air_temp", kind: "sensor", class: "temperature", unit: "°C" },
    { id: "air_rh", kind: "sensor", class: "humidity", unit: "%" },
    { id: "light", kind: "sensor", class: "illuminance", unit: "lux" },
    { id: "soil_moisture", kind: "sensor", class: "moisture", unit: "%" },
    { id: "battery", kind: "sensor", class: "battery", unit: "%" },
    { id: "leaf_wetness", kind: "sensor", class: "wetness" },
  ],
});

/** As if the node had connected and published its meta. */
export const seedMeta = (t: TestApp, meta: Meta, now = new Date()) =>
  t.db.transaction((tx) => applyMeta(tx, meta, now));

let n = 0;
/** A node id no other test uses (per prefix). */
export const nodeId = (role: string, base: number) => `rz-${role}-${(base + n++).toString(16).padStart(6, "0")}`;

/** A battery pot node with a float and a water probe (hydroculture, Kratky, water culture). */
export const potFloatMeta = (id: string): Meta => ({
  v: 1,
  id,
  role: "pot",
  power: "battery",
  report_s: 10_800,
  entities: [
    { id: "level_pot", kind: "binary_sensor", class: "water_level" },
    { id: "water_temp", kind: "sensor", class: "temperature", unit: "°C" },
    { id: "battery", kind: "sensor", class: "battery", unit: "%" },
  ],
});

type PotOpts = {
  potType: PotType;
  /** Defaults to `{ mode: "now" }`. */
  trigger?: Trigger;
  /** Float trigger check (WS-VER-01b) passed. Default true. */
  verified?: boolean;
  /** One living plant in the pot. Default true. */
  plant?: boolean;
};

/**
 * A battery pot node attached to a new pot of `potType`: moisture on soil, the float on the others, bound with its
 * own role, online, with its trigger set. Samples are the caller's (the tests run their own engine).
 */
export async function potNode(t: TestApp, opts: PotOpts) {
  const h = careApi(() => t);
  const soil = opts.potType === "soil_pot";
  const nid = nodeId("pot", 0xf40000);
  await seedMeta(t, soil ? potMeta(nid) : potFloatMeta(nid));
  const sys = await h.pot(await h.room(), { type: opts.potType, name: `Pot ${nid.slice(-4)}` });
  const role = soil ? "soil_moisture" : "level_pot";
  await h.ok("POST", `/api/nodes/${nid}/adopt`, {
    bindings: [{ entity_id: role, target_type: "system", target_id: sys.id, role }],
  });
  await t.db
    .update(node)
    .set({ conn: "online", potTrigger: opts.trigger ?? { mode: "now" } })
    .where(eq(node.id, nid));
  if (opts.verified ?? true)
    await t.db
      .update(binding)
      .set({ verifiedAt: new Date() })
      .where(and(eq(binding.nodeId, nid), isNull(binding.validTo)));
  const plant = (opts.plant ?? true) ? await h.plant({ type: "site", id: sys.sites[0]!.id }) : null;
  return { nodeId: nid, systemId: sys.id, siteId: sys.sites[0]!.id, plantId: plant?.id ?? null, role };
}
