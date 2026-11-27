import type { NodeView } from "@rhizel/shared";
import { useSystems } from "../../api/queries";
import { strings } from "../../strings";
import { TextField } from "../fields";
import { cannotTake } from "./attachRules";

const N = strings.nodes;

/** Pick a system (those that can't take this node are greyed out with why) and, optionally, a name. */
export function AttachForm({
  node,
  systemId,
  onSystem,
  name,
  onName,
}: {
  node: Pick<NodeView, "entities" | "simulated">;
  systemId: string | null;
  onSystem: (id: string) => void;
  name: string;
  onName: (v: string) => void;
}) {
  const systems = useSystems();
  const active = (systems.data ?? []).filter((s) => s.status !== "retired");
  const chosen = active.find((s) => s.id === systemId);
  return (
    <div className="stack">
      <TextField label={N.name} value={name} onChange={onName} />
      {active.length === 0 ? (
        <p className="muted">{N.noSystems}</p>
      ) : (
        <fieldset className="kit-card node-systems">
          <legend className="field-label field-req">{N.system}</legend>
          {active.map((s) => {
            const why = cannotTake(node, s);
            return (
              <label key={s.id} className="kit-row node-system" data-disabled={why ? "true" : undefined}>
                <input
                  type="radio"
                  name="system"
                  checked={systemId === s.id}
                  disabled={Boolean(why)}
                  onChange={() => onSystem(s.id)}
                />
                <span className="kit-row-main">
                  <span className="kit-row-title">{s.name}</span>
                  {why && <span className="kit-row-sub">{why}</span>}
                </span>
              </label>
            );
          })}
        </fieldset>
      )}
      {chosen && <p className="muted small">{N.attachNote(chosen.name)}</p>}
    </div>
  );
}
