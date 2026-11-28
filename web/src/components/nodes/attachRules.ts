import { type AttachRefusal, attachRefusal, type NodeView, type SystemView } from "@rhizel/shared";
import { strings } from "../../strings";

const N = strings.nodes;
const WHY: Record<AttachRefusal, string> = { test_only: N.testOnly, no_water: N.noWater };

/** Why a system can't take this node, or null (the server refuses the same, from the same shared rule). */
export function cannotTake(node: Pick<NodeView, "entities" | "simulated">, s: SystemView): string | null {
  const why = attachRefusal(
    { simulated: node.simulated, classes: node.entities.filter((e) => !e.gone).map((e) => e.class ?? null) },
    { isTest: s.is_test, hasReservoir: Boolean(s.reservoir) },
  );
  return why ? WHY[why] : null;
}
