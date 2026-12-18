import { type SQL, sql } from "drizzle-orm";
import { clockNow } from "../clock.js";
import type { Db, Executor } from "../db/client.js";
import type { DeviceSoil } from "../env/soilHooks.js";
import type { BusEvent, EventBus } from "../events/bus.js";
import { isFresh } from "./status.js";

type Value = Extract<BusEvent, { type: "ext_value" }>;

type Row = {
  system_id: string;
  mapping_id: string;
  device_id: string;
  name: string;
  enabled: boolean;
  stale_after_s: number;
  last_value: number | null;
  last_at: string | Date | null;
};

/**
 * Soil moisture readings resolved to their soil pot: on the pot itself, or on a living plant potted in one now (a
 * plant moved out of soil counts nowhere). Only placed readings; `withValue` keeps those with a stored value.
 */
async function soilRows(db: Executor, where: SQL): Promise<Row[]> {
  return (await db.execute(sql`
    SELECT x.system_id, m.id AS mapping_id, d.id AS device_id, d.name, d.enabled, d.stale_after_s,
      m.last_value, m.last_at
    FROM ext_mapping m
    JOIN ext_device d ON d.id = m.device_id
    CROSS JOIN LATERAL (
      SELECT s.id AS system_id FROM system s
      WHERE m.target_type = 'system' AND s.id = m.target_id AND s.type = 'soil_pot' AND s.status <> 'retired'
      UNION ALL
      SELECT s.id FROM placement p
      JOIN site st ON st.id = p.site_id
      JOIN system s ON s.id = st.system_id AND s.type = 'soil_pot' AND s.status <> 'retired'
      JOIN plant pl ON pl.id = p.plant_id AND pl.status = 'alive'
      WHERE m.target_type = 'plant' AND p.plant_id = m.target_id AND p.valid_to IS NULL
      LIMIT 1) x
    WHERE m.metric = 'soil_moisture' AND ${where}`)) as unknown as Row[];
}

/** The `DeviceSoilSource` (env/soilHooks): switched-on devices' stored soil moisture, fresh or stale, per pot. */
export async function deviceSoilSource(db: Executor, now: Date, systemIds?: string[]): Promise<DeviceSoil[]> {
  const only = systemIds
    ? sql`x.system_id IN (${sql.join(
        systemIds.map((id) => sql`${id}::uuid`),
        sql`, `,
      )})`
    : sql`true`;
  const rows = await soilRows(db, sql`d.enabled AND m.last_value IS NOT NULL AND m.last_at IS NOT NULL AND ${only}`);
  return rows.map((r) => {
    const at = new Date(r.last_at!);
    return {
      systemId: r.system_id,
      mappingId: r.mapping_id,
      deviceId: r.device_id,
      deviceName: r.name,
      value: Number(r.last_value),
      at,
      fresh: isFresh(at, r.stale_after_s, now),
    };
  });
}

export type ExtSoilDeps = {
  db: Db;
  bus: EventBus;
  log: { warn(obj: object, msg: string): void };
  /** The care side (care/potTasks `deviceSoilHook`), handed in by buildApp so this module never imports care. */
  onSoil: (input: {
    systemId: string;
    mappingId: string;
    deviceName: string;
    value: number;
    at: Date;
  }) => Promise<void>;
};

/**
 * Hands each fresh soil moisture value to the care side (MQ): resolved to its soil pot, from a switched-on device,
 * within the device's stale time. Its own listener, in order, never the rules engine's queue (06 WS-DET-10).
 */
export class ExtSoil {
  private chain: Promise<void> = Promise.resolve();
  private off: (() => void) | null = null;

  constructor(private readonly deps: ExtSoilDeps) {}

  listen(): void {
    if (this.off) return;
    this.off = this.deps.bus.on((e) => {
      if (e.type === "ext_value" && e.metric === "soil_moisture") void this.queue(() => this.onValue(e));
    });
  }

  stop(): void {
    this.off?.();
    this.off = null;
  }

  /** Resolves once everything given so far has been handled (tests, shutdown). */
  async settled(): Promise<void> {
    let last: Promise<void>;
    do {
      last = this.chain;
      await last;
    } while (last !== this.chain);
  }

  private queue(fn: () => Promise<void>): Promise<void> {
    this.chain = this.chain
      .then(fn)
      .catch((err) => this.deps.log.warn({ err: String(err) }, "external soil moisture check failed"));
    return this.chain;
  }

  async onValue(e: Value): Promise<void> {
    const [r] = await soilRows(this.deps.db, sql`m.id = ${e.mappingId}::uuid`);
    if (!r?.enabled || !isFresh(e.at, r.stale_after_s, clockNow())) return;
    await this.deps.onSoil({
      systemId: r.system_id,
      mappingId: r.mapping_id,
      deviceName: r.name,
      value: e.value,
      at: e.at,
    });
  }
}
