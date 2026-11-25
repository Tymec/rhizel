import { useState } from "react";
import { useSettings } from "../../api/careQueries";
import { useBroker, useNodes } from "../../api/nodeQueries";
import { AddNodeSheet } from "../../components/nodes/AddNodeSheet";
import { NodeRow } from "../../components/nodes/NodeRow";
import { nodeName } from "../../components/nodes/nodeWords";
import { errorText } from "../../components/SaveForm";
import { Skeleton } from "../../components/Skeleton";
import { strings } from "../../strings";

const N = strings.nodes;

/** Settings › Nodes (M2): nodes waiting to be attached, attached ones, removed ones on request. */
export function Nodes({ current, children }: { current?: string; children?: React.ReactNode }) {
  const broker = useBroker();
  const [showRemoved, setShowRemoved] = useState(false);
  const [adding, setAdding] = useState(false);
  const nodes = useNodes(showRemoved);
  const tz = useSettings().data?.timezone ?? "UTC";
  if (broker.data && !broker.data.configured && nodes.data?.length === 0) return <p className="muted">{N.noBroker}</p>;
  const list = nodes.data ?? [];
  const waiting = list.filter((n) => n.status === "waiting");
  const attached = list.filter((n) => n.status === "attached");
  const removed = list.filter((n) => n.status === "removed");
  const noLogin = list.filter((n) => n.login_missing && n.status !== "removed");
  const group = (title: string, items: typeof list) =>
    items.length > 0 && (
      <section aria-label={title} className="stack-tight">
        <h2 className="settings-group-title">{title}</h2>
        <div className="kit-card">
          {items.map((n) => (
            <NodeRow key={n.id} n={n} tz={tz} current={n.id === current} />
          ))}
        </div>
      </section>
    );
  return (
    <>
      {children}
      {broker.data && !broker.data.configured && <p className="muted">{N.noBroker}</p>}
      {broker.data?.configured && (
        <button type="button" className="button-main node-add" onClick={() => setAdding(true)}>
          {N.add.button}
        </button>
      )}
      {adding && <AddNodeSheet onClose={() => setAdding(false)} />}
      {nodes.isPending ? (
        <Skeleton kind="rows" rows={2} />
      ) : nodes.isError ? (
        <p role="alert">{errorText(nodes.error)}</p>
      ) : (
        <>
          {list.length === 0 && <p className="muted">{N.empty}</p>}
          {group(N.waitingN(waiting.length), waiting)}
          {group(N.attachedN(attached.length), attached)}
          {noLogin.map((n) => (
            <p key={n.id} role="alert" className="notice-warn">
              {N.noLogin(nodeName(n))}
            </p>
          ))}
          {showRemoved && group(N.removedN(removed.length), removed)}
          <button type="button" className="link-button" onClick={() => setShowRemoved((v) => !v)}>
            {showRemoved ? N.hideRemoved : N.showRemoved}
          </button>
          <p className="muted small">{N.intro}</p>
        </>
      )}
    </>
  );
}
