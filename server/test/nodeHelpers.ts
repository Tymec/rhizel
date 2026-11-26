import type { Meta } from "@rhizel/protocol";
import { applyMeta } from "../src/nodes/meta.js";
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
