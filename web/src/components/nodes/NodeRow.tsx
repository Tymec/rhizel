import type { NodeListItem } from "@rhizel/shared";
import { Link } from "react-router";
import { strings } from "../../strings";
import { Icon } from "../icons";
import { liveLine, nodeName } from "./nodeWords";

const N = strings.nodes;

/** A dot in the node's state colour: green online, grey asleep / not yet, amber late or offline. */
export function LiveDot({ liveness }: { liveness: NodeListItem["liveness"] }) {
  return <span className="node-dot" data-live={liveness} aria-hidden="true" />;
}

/** One node in a list: name (or id), what it is and how it's doing, its battery; opens its page. */
export function NodeRow({ n, tz, current }: { n: NodeListItem; tz: string; current?: boolean }) {
  const waiting = n.status === "waiting";
  return (
    <Link
      to={waiting ? `/nodes/${n.id}?setup=1` : `/nodes/${n.id}`}
      className="kit-row node-row"
      aria-current={current ? "page" : undefined}
    >
      <LiveDot liveness={n.liveness} />
      <span className="kit-row-main">
        <span className="kit-row-title ellipsis">
          {nodeName(n)}
          {n.simulated && <span className="badge badge-plain node-sim">{N.simulated}</span>}
        </span>
        <span className="kit-row-sub ellipsis">{liveLine(n, tz)}</span>
      </span>
      {waiting ? (
        <span className="node-attach">
          {N.attachLink}
          <Icon name="forward" size={15} />
        </span>
      ) : (
        <>
          {n.battery_pct !== null && <span className="muted small tabular">{Math.round(n.battery_pct)} %</span>}
          <Icon name="forward" size={16} className="kit-row-chevron" />
        </>
      )}
    </Link>
  );
}
