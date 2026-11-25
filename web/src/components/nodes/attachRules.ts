import type { NodeView, SystemView } from "@rhizel/shared";
import { strings } from "../../strings";

const N = strings.nodes;
const CHEMISTRY = new Set(["ph", "ec", "tds"]);

/** Why a system can't take this node, or null (the server says the same on attach). */
export function cannotTake(node: Pick<NodeView, "entities" | "simulated">, s: SystemView): string | null {
  if (node.simulated && !s.is_test) return N.testOnly;
  if (!s.reservoir && node.entities.some((e) => !e.gone && e.class && CHEMISTRY.has(e.class))) return N.noWater;
  return null;
}
