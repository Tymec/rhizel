import { type BindingInput, isRiskyEntity, type NodeView } from "@rhizel/shared";
import { useState } from "react";
import { useUpdateBindings } from "../../api/nodeQueries";
import { useNotify } from "../../api/notifyQueries";
import { strings } from "../../strings";
import { errorText } from "../SaveForm";
import { Sheet } from "../Sheet";
import { useToast } from "../Toast";
import { BindingsEditor, useAllRacks } from "./BindingsEditor";
import { nodeName } from "./nodeWords";

const B = strings.nodes.bindings;

/** Edit per-entity bindings and rack placement for an already-adopted node (M5b §4.2). */
export function BindingsSheet({ node, onClose }: { node: NodeView; onClose: () => void }) {
  const update = useUpdateBindings(node.id);
  const notify = useNotify();
  const racks = useAllRacks().data ?? [];
  const toast = useToast();

  const [rackId, setRackId] = useState<string>(node.rack_id ?? "");
  const [bindings, setBindings] = useState<Record<string, BindingInput | null>>(() => {
    const init: Record<string, BindingInput | null> = {};
    for (const e of node.entities) {
      if (!e.gone && e.binding) {
        init[e.id] = {
          entity_id: e.id,
          target_type: e.binding.target_type,
          target_id: e.binding.target_id,
          role: e.binding.role,
        };
      }
    }
    return init;
  });

  const boundList = Object.values(bindings).filter((b): b is BindingInput => b !== null);
  const bindsRisky = boundList.some((b) => {
    const e = node.entities.find((x) => x.id === b.entity_id);
    return e ? isRiskyEntity({ kind: e.kind, class: e.class ?? undefined }) : false;
  });
  const pushBlocked = bindsRisky && notify.data !== undefined && !notify.data.push_ready;

  return (
    <Sheet
      open
      title={B.title}
      sub={nodeName(node)}
      onClose={onClose}
      footer={
        <button
          type="button"
          className="button-main"
          disabled={update.isPending || pushBlocked}
          onClick={() =>
            update.mutate(
              { rack_id: rackId || null, bindings: boundList },
              {
                onSuccess: () => {
                  toast.show(B.saved);
                  onClose();
                },
                onError: (err) => toast.show(errorText(err)),
              },
            )
          }
        >
          {strings.nodes.save}
        </button>
      }
    >
      <BindingsEditor
        node={node}
        bindings={bindings}
        onChange={setBindings}
        leadingField={
          racks.length > 0 ? (
            <label className="field">
              <span className="field-label">{B.rack}</span>
              <select className="field-input" value={rackId} onChange={(e) => setRackId(e.target.value)}>
                <option value="">{B.noRack}</option>
                {racks.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </select>
            </label>
          ) : undefined
        }
      />
    </Sheet>
  );
}
