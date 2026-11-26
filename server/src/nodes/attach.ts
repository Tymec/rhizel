import { isRiskyEntity, type KnownClass } from "@rhizel/protocol";

export type EntityRow = { entityId: string; kind: string; class: string | null; goneAt: Date | null };
export type BindTarget = { type: "reservoir" | "system"; role: string };

/** A set of protocol classes (03 §3), checked against the ones the protocol knows; looked up by any class string. */
const classes = (...c: KnownClass[]): ReadonlySet<string> => new Set(c);
/** Classes measured in the water: they belong to the reservoir (07 §1). */
const WATER = classes("ph", "ec", "tds", "water_level");
/** Classes about the place or the pot: they belong to the system. */
const PLACE = classes("humidity", "illuminance", "moisture", "battery");
/** The node needs a reservoir for these (a unit node on a soil pot measures nothing). */
export const CHEMISTRY = classes("ph", "ec", "tds");

/**
 * Where a known sensor binds when a node is attached (design §6): water things to the reservoir (to the system when
 * it has none, e.g. a pot node's float on a jar), the rest to the system. Unknown classes, leak sensors and water
 * movers stay unbound.
 */
export function bindableTarget(e: EntityRow, hasReservoir: boolean): BindTarget | null {
  if (e.goneAt || !e.class || isRiskyEntity({ kind: e.kind, class: e.class })) return null;
  const water =
    WATER.has(e.class) ||
    (e.class === "temperature" && (e.entityId === "water_temp" || e.entityId.startsWith("water")));
  if (water) return { type: hasReservoir ? "reservoir" : "system", role: e.entityId };
  if (PLACE.has(e.class) || e.class === "temperature") return { type: "system", role: e.entityId };
  return null;
}
