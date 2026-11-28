import { useAckAlert, useAlerts } from "../../api/sensorQueries";
import { strings } from "../../strings";
import { Icon } from "../icons";
import { alertLine, sinceText } from "./alertWords";

/**
 * A calm banner per open alert on a system or node page (M5a design §6): urgent ones filled in the alert colour,
 * warnings muted. Seen ones stay until the condition clears, without the button.
 */
export function AlertBanners(p: { systemId: string } | { nodeId: string }) {
  const q = useAlerts("systemId" in p ? { system_id: p.systemId, open: true } : { node_id: p.nodeId, open: true });
  const ack = useAckAlert();
  const list = [...(q.data ?? [])].sort(
    (a, b) => Number(b.severity === "critical") - Number(a.severity === "critical"),
  );
  if (!list.length) return null;
  return (
    <section className="stack-tight" aria-label={strings.alerts.title}>
      {list.map((a) => (
        <div
          key={a.id}
          className="alert-banner"
          role="status"
          data-urgent={a.severity === "critical" ? "true" : "false"}
        >
          <Icon name="warn" size={20} />
          <span className="alert-banner-text">
            <b>{alertLine(a)}</b>
            <small>{strings.alerts.since(sinceText(a.opened_at))}</small>
          </span>
          {!a.acked_at && (
            <button
              type="button"
              className="alert-banner-button"
              disabled={ack.isPending}
              onClick={() => ack.mutate(a.id)}
            >
              {strings.alerts.gotIt}
            </button>
          )}
        </div>
      ))}
    </section>
  );
}
