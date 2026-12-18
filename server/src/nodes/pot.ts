import { type CareKind, PASSIVE_POT_TYPES, type PotButton, type PotType, type Trigger } from "@rhizel/shared";
import { sql } from "drizzle-orm";
import type { Executor } from "../db/client.js";
import { leadPlant } from "../plants/dryLevel.js";

export type PotContext = {
  potType: PotType;
  node: {
    id: string;
    name: string | null;
    power: string;
    status: string;
    trigger: Trigger;
    button: PotButton | null;
  };
  leadPlantId: string | null;
  binding: { role: string; verifiedAt: Date | null };
};

/** Trigger of a node with none stored (adopted before templates): reading tasks stay off, the interval runs. */
const TRIGGER_OFF: Trigger = { mode: "off" };

/**
 * What a pot node's reading on `systemId` means: the pot type is the attached system's type, never stored on the
 * node, so a moved node or a changed system type changes it (MG design, Behaviour). Null when the system isn't a
 * live passive pot, or the node isn't an attached battery node bound to it with `role`.
 */
export async function potContext(
  db: Executor,
  systemId: string,
  nodeId: string,
  role: string,
): Promise<PotContext | null> {
  const rows = (await db.execute(sql`
    SELECT s.type, n.id, n.name, n.power, n.status, n.pot_trigger, n.pot_button, b.role, b.verified_at
    FROM system s
    JOIN binding b ON b.target_type = 'system' AND b.target_id = s.id AND b.valid_to IS NULL
    JOIN node n ON n.id = b.node_id
    WHERE s.id = ${systemId} AND s.status <> 'retired' AND b.node_id = ${nodeId} AND b.role = ${role}
      AND n.removed_at IS NULL
    LIMIT 1`)) as unknown as {
    type: string;
    id: string;
    name: string | null;
    power: string;
    status: string;
    pot_trigger: Trigger | null;
    pot_button: PotButton | null;
    role: string;
    verified_at: string | Date | null;
  }[];
  const r = rows[0];
  if (!r || !(PASSIVE_POT_TYPES as readonly string[]).includes(r.type)) return null;
  if (r.power !== "battery" || r.status !== "attached") return null;
  return {
    potType: r.type as PotType,
    node: {
      id: r.id,
      name: r.name,
      power: r.power,
      status: r.status,
      trigger: r.pot_trigger ?? TRIGGER_OFF,
      button: r.pot_button,
    },
    leadPlantId: await leadPlant(db, systemId),
    binding: { role: r.role, verifiedAt: r.verified_at ? new Date(r.verified_at) : null },
  };
}

/**
 * The newest care log of `kind` on the pot: on the system or on any plant placed in it now (a water log can land on
 * the plant), or the newest at or before `notAfter`. Null when there is none.
 */
export async function lastPotLog(
  db: Executor,
  systemId: string,
  kind: CareKind,
  notAfter?: Date,
): Promise<Date | null> {
  const cap = notAfter ? sql`AND m.time <= ${notAfter.toISOString()}::timestamptz` : sql``;
  const rows = (await db.execute(sql`
    SELECT max(m.time) AS at FROM maintenance m
    WHERE m.kind = ${kind} ${cap} AND (
      (m.scope_type = 'system' AND m.scope_id = ${systemId})
      OR (m.scope_type = 'plant' AND m.scope_id IN (
        SELECT p.plant_id FROM placement p JOIN site s ON s.id = p.site_id
        WHERE s.system_id = ${systemId} AND p.valid_to IS NULL)))`)) as unknown as {
    at: string | Date | null;
  }[];
  const at = rows[0]?.at;
  return at ? new Date(at) : null;
}
