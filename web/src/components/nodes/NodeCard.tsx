import type { SystemNodeCard } from "@rhizel/shared";
import { Link } from "react-router";
import { useSettings } from "../../api/careQueries";
import { useSystemNodes } from "../../api/nodeQueries";
import { strings } from "../../strings";
import { Icon } from "../icons";
import { LiveDot } from "./NodeRow";
import { clock, liveWord, nodeName, roleWord, sensorName, withUnit } from "./nodeWords";

const N = strings.nodes;

/** The nodes on a system (M2): one card each, linking to the node. Shows nothing without nodes. */
export function SystemNodes({ systemId }: { systemId: string }) {
  const nodes = useSystemNodes(systemId);
  const tz = useSettings().data?.timezone ?? "UTC";
  if (!nodes.data?.length) return null;
  return (
    <section className="stack-tight" aria-label={N.title}>
      <div className="section-h">
        <h2>{N.title}</h2>
      </div>
      {nodes.data.map((n) => (
        <NodeCard key={n.id} n={n} tz={tz} />
      ))}
    </section>
  );
}

function statusLine(n: SystemNodeCard, tz: string): string {
  const last = clock(n.last_seen_at, tz);
  const next = clock(n.next_wake_at, tz);
  return [
    last && N.statusSub.lastOnline(last),
    n.liveness === "asleep" && next && N.statusSub.nextWake(next).toLowerCase(),
    n.battery_pct !== null && N.card.battery(Math.round(n.battery_pct)),
  ]
    .filter(Boolean)
    .join(" · ");
}

function chip(v: SystemNodeCard["values"][number]): string | null {
  if (typeof v.value !== "boolean") return null;
  if (v.entity_id === "level_low") return N.card.levelLow(v.value);
  if (v.entity_id === "level_critical") return N.card.levelCritical(v.value);
  if (v.entity_id === "level_pot") return N.card.potFloat(v.value);
  if (v.class === "leak") return N.card.leak(sensorName({ id: v.entity_id }), v.value);
  return N.card.onOff(sensorName({ id: v.entity_id }), v.value);
}

/** A level sensor warns when the water is below its mark; a leak probe is the other way round, and a wet one is danger. */
function chipTone(v: SystemNodeCard["values"][number]): "warn" | "danger" | undefined {
  if (v.entity_id === "level_pot") return undefined;
  if (v.class === "leak") return v.value === true ? "danger" : undefined;
  return v.value === false ? "warn" : undefined;
}

function NodeCard({ n, tz }: { n: SystemNodeCard; tz: string }) {
  // A card's status line already carries the next wake, so an asleep node reads plain "asleep" here.
  const live = n.liveness === "asleep" ? "asleep" : liveWord(n.liveness, n.next_wake_at, tz);
  const chips = n.values.map((v) => ({ v, text: chip(v) })).filter((c) => c.text);
  const numbers = n.values.filter((v) => typeof v.value === "number");
  return (
    <Link to={`/nodes/${n.id}`} className="kit-card node-card pressable">
      <span className="node-card-head">
        <LiveDot liveness={n.liveness} />
        <span className="kit-row-main">
          <span className="kit-row-title">
            {nodeName(n)}
            {n.simulated && <span className="badge badge-plain node-sim">{N.simulated}</span>}
          </span>
          <span className="kit-row-sub">{`${roleWord(n.role)} · ${live}`}</span>
          {statusLine(n, tz) && <span className="kit-row-sub">{statusLine(n, tz)}</span>}
        </span>
        <Icon name="forward" size={16} className="kit-row-chevron" />
      </span>
      {chips.length > 0 && (
        <span className="node-chips">
          {chips.map(({ v, text }) => (
            <span
              key={v.entity_id}
              className="node-chip"
              data-warn={chipTone(v) === "warn" ? "true" : undefined}
              data-danger={chipTone(v) === "danger" ? "true" : undefined}
            >
              {text}
            </span>
          ))}
        </span>
      )}
      {numbers.length > 0 && (
        <span className="node-values">
          {numbers.map((v) => (
            <span key={v.entity_id} className="node-value" data-stale={v.stale ? "true" : undefined}>
              <span className="muted small">{sensorName({ id: v.entity_id })}</span>
              <b className="tabular">{withUnit(v.value as number, v.unit, null, v.entity_id)}</b>
            </span>
          ))}
        </span>
      )}
    </Link>
  );
}
