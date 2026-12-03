import { Link } from "react-router";
import { useAckAlert, useAlerts } from "../../api/sensorQueries";
import { strings } from "../../strings";
import { Icon } from "../icons";
import { alertDanger, alertLine, sinceText } from "./alertWords";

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
    <section className="kit-card alert-banners" aria-label={strings.alerts.title}>
      {list.map((a) => {
        const urgent = a.severity === "critical";
        return (
          <div
            key={a.id}
            className="alert-banner"
            role="status"
            data-urgent={urgent ? "true" : "false"}
            data-tone={alertDanger(a) ? "danger" : undefined}
          >
            <Icon name="warn" size={18} className="alert-banner-icon" />
            <span className="alert-banner-text">
              <span className="alert-banner-title">
                {urgent && <span className="badge alert-banner-badge">{strings.alerts.urgent}</span>}
                <b>{alertLine(a)}</b>
              </span>
              <small className="muted">{strings.alerts.since(sinceText(a.opened_at))}</small>
            </span>
            {a.scope.type === "node" &&
              a.metric &&
              (a.kind === "pen_mismatch" ||
                a.kind === "calibration_due" ||
                a.kind === "uncalibrated" ||
                a.kind === "probe_slope_low") && (
                <Link
                  to={`/nodes/${encodeURIComponent(a.scope.id)}?calibrate=${encodeURIComponent(a.metric)}`}
                  className="alert-banner-button"
                >
                  {strings.alerts.calibrate}
                </Link>
              )}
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
        );
      })}
    </section>
  );
}
