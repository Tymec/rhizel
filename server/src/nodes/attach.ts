import { isRiskyEntity, type KnownClass } from "@rhizel/protocol";
import { isWaterEntity } from "@rhizel/shared";

export type EntityRow = { entityId: string; kind: string; class: string | null; goneAt: Date | null };
export type BindTarget = { type: "reservoir" | "system"; role: string };

/** A set of protocol classes (03 §3), checked against the ones the protocol knows; looked up by any class string. */
const classes = (...c: KnownClass[]): ReadonlySet<string> => new Set(c);
/** Classes about the place or the pot: they belong to the system. */
const PLACE = classes("humidity", "illuminance", "moisture", "battery");

/**
 * Where a known sensor binds when a node is attached (design §6): water things to the reservoir (to the system when
 * it has none, e.g. a pot node's float on a jar), the rest to the system. Unknown classes, leak sensors and water
 * movers stay unbound.
 */
export function bindableTarget(e: EntityRow, hasReservoir: boolean): BindTarget | null {
  if (e.goneAt || !e.class || isRiskyEntity({ kind: e.kind, class: e.class })) return null;
  if (isWaterEntity({ id: e.entityId, class: e.class })) {
    return { type: hasReservoir ? "reservoir" : "system", role: e.entityId };
  }
  if (PLACE.has(e.class) || e.class === "temperature") return { type: "system", role: e.entityId };
  return null;
}
