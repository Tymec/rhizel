import type { AlertView } from "@rhizel/shared";
import { Link } from "react-router";
import { useAckAlert } from "../../api/sensorQueries";
import { strings } from "../../strings";
import { alertDanger, alertLine, closedDay, lastedText, sinceText } from "./alertWords";

const T = strings.alerts;

/** Where an alert goes: its safety view, system, or node. */
const alertHref = (a: AlertView) => {
  if (a.kind === "maintenance_expiring" && a.scope.type === "node" && a.metric) {
    return `/safety?extend=${encodeURIComponent(a.scope.id)}:${encodeURIComponent(a.metric)}`;
  }
  if (a.scope.type === "rack" || a.kind === "sensor_test_due" || a.kind === "bus_disagreement") {
    return "/safety";
  }
  return a.scope.type === "node" && a.scope.id !== "broker"
    ? `/nodes/${a.scope.id}`
    : a.scope.system_ids[0]
      ? `/systems/${a.scope.system_ids[0]}`
      : "/alerts";
};

/** One alert in a list (Today, Alerts): what, where, since when, and "Got it" until someone has. */
export function AlertRow({ a }: { a: AlertView }) {
  const ack = useAckAlert();
  const urgent = a.severity === "critical";
  const closed = a.closed_at !== null;
  return (
    <li
      className="alert-row"
      data-urgent={urgent && !closed ? "true" : undefined}
      data-tone={alertDanger(a) ? "danger" : undefined}
      data-closed={closed ? "true" : undefined}
    >
      <span className="alert-dot" aria-hidden="true" />
      <Link to={alertHref(a)} className="alert-row-main">
        <span className="alert-row-title">
          {urgent && !closed && (
            <span className={`badge ${alertDanger(a) ? "badge-danger" : "badge-warn"} alert-tag`}>{T.urgent}</span>
          )}
          <b>{alertLine(a)}</b>
          {a.test && <span className="badge chip-test">{strings.nodes.testBadge}</span>}
        </span>
        <span className="muted small">
          {a.scope.id === "broker" ? T.allNodes : a.scope.name} ·{" "}
          {closed ? T.lasted(closedDay(a), lastedText(a)) : T.since(sinceText(a.opened_at))}
        </span>
      </Link>
      {!closed &&
        (a.acked_at ? (
          <span className="muted small">{T.seen}</span>
        ) : (
          <button
            type="button"
            className="button-soft alert-got"
            disabled={ack.isPending}
            onClick={() => ack.mutate(a.id)}
          >
            {T.gotIt}
          </button>
        ))}
    </li>
  );
}
