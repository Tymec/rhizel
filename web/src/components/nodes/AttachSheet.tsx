import type { NodeView } from "@rhizel/shared";
import { useState } from "react";
import { useAttachNode } from "../../api/nodeQueries";
import { strings } from "../../strings";
import { errorText } from "../SaveForm";
import { Sheet } from "../Sheet";
import { useToast } from "../Toast";
import { AttachForm } from "./AttachForm";
import { nodeName } from "./nodeWords";

const N = strings.nodes;

/** Attach (or move) a node: pick a system, optionally name it. Its known sensors bind there. */
export function AttachSheet({ node, onClose }: { node: NodeView; onClose: () => void }) {
  const attach = useAttachNode(node.id);
  const toast = useToast();
  const [systemId, setSystemId] = useState<string | null>(null);
  const [name, setName] = useState("");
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
          disabled={!systemId || attach.isPending}
          onClick={() =>
            attach.mutate(
              { system_id: systemId!, ...(name.trim() && { name: name.trim() }) },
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
      <AttachForm node={node} systemId={systemId} onSystem={setSystemId} name={name} onName={setName} />
    </Sheet>
  );
}
