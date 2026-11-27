import { useState } from "react";
import { useSettings } from "../../api/careQueries";
import { useBroker, useNodes } from "../../api/nodeQueries";
import { Icon } from "../../components/icons";
import { EmptyBox } from "../../components/kit";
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
  if (broker.data && !broker.data.configured && nodes.data?.length === 0)
    return <EmptyBox icon="node" text={N.noBroker} />;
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
      <div className="nodes-intro-row">
        <p className="muted settings-intro">{N.intro}</p>
        {broker.data?.configured && (
          <button type="button" className="link-button settings-add" onClick={() => setAdding(true)}>
            <Icon name="plus" size={16} />
            {N.add.button}
          </button>
        )}
      </div>
      {broker.data && !broker.data.configured && <EmptyBox icon="node" text={N.noBroker} />}
      {adding && <AddNodeSheet onClose={() => setAdding(false)} />}
      {nodes.isPending ? (
        <Skeleton kind="rows" rows={2} />
      ) : nodes.isError ? (
        <p role="alert">{errorText(nodes.error)}</p>
      ) : (
        <>
          {list.length === 0 && <EmptyBox icon="node" text={N.empty} />}
          {group(N.waitingN(waiting.length), waiting)}
          {group(N.attachedN(attached.length), attached)}
          {noLogin.map((n) => (
            <p key={n.id} role="alert" className="notice-warn">
              {N.noLogin(nodeName(n))}
            </p>
          ))}
          {showRemoved && group(N.removedN(removed.length), removed)}
          <button type="button" className="link-button nodes-removed-toggle" onClick={() => setShowRemoved((v) => !v)}>
            {showRemoved ? N.hideRemoved : N.showRemoved}
          </button>
        </>
      )}
    </>
  );
}
