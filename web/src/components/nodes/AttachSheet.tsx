import type { NodeView, SystemView } from "@rhizel/shared";
import { useState } from "react";
import { useAttachNode } from "../../api/nodeQueries";
import { useSystems } from "../../api/queries";
import { strings } from "../../strings";
import { TextField } from "../fields";
import { errorText } from "../SaveForm";
import { Sheet } from "../Sheet";
import { useToast } from "../Toast";
import { nodeName } from "./nodeWords";

const N = strings.nodes;
const CHEMISTRY = new Set(["ph", "ec", "tds"]);

/** Why a system can't take this node, or null (the server says the same on attach). */
export function cannotTake(node: Pick<NodeView, "entities" | "simulated">, s: SystemView): string | null {
  if (node.simulated && !s.is_test) return N.testOnly;
  if (!s.reservoir && node.entities.some((e) => !e.gone && e.class && CHEMISTRY.has(e.class))) return N.noWater;
  return null;
}

/** Attach (or move) a node: pick a system, optionally name it. Its known sensors bind there. */
export function AttachSheet({ node, onClose }: { node: NodeView; onClose: () => void }) {
  const systems = useSystems();
  const attach = useAttachNode(node.id);
  const toast = useToast();
  const [systemId, setSystemId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const active = (systems.data ?? []).filter((s) => s.status !== "retired");
  const chosen = active.find((s) => s.id === systemId);
  return (
    <Sheet
      open
      title={N.attachTitle}
      sub={nodeName(node)}
      onClose={onClose}
      footer={
        <button
          type="button"
          className="button-main"
          disabled={!chosen || attach.isPending}
          onClick={() =>
            attach.mutate(
              { system_id: chosen!.id, ...(name.trim() && { name: name.trim() }) },
              {
                onSuccess: () => {
                  toast.show(N.attached);
                  onClose();
                },
                onError: (err) => toast.show(errorText(err)),
              },
            )
          }
        >
          {N.attachConfirm}
        </button>
      }
    >
      <div className="stack">
        <TextField label={N.name} value={name} onChange={setName} />
        {active.length === 0 ? (
          <p className="muted">{N.noSystems}</p>
        ) : (
          <fieldset className="kit-card node-systems">
            <legend className="field-label">{N.system}</legend>
            {active.map((s) => {
              const why = cannotTake(node, s);
              return (
                <label key={s.id} className="kit-row node-system" data-disabled={why ? "true" : undefined}>
                  <input
                    type="radio"
                    name="system"
                    checked={systemId === s.id}
                    disabled={Boolean(why)}
                    onChange={() => setSystemId(s.id)}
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
    </Sheet>
  );
}
