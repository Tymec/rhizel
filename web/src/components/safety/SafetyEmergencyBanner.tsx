import { entityWords } from "@rhizel/shared";
import { Link } from "react-router";
import { useSafety, useSafetySilence } from "../../api/safetyQueries";
import { strings } from "../../strings";
import { errorText } from "../SaveForm";
import { useToast } from "../Toast";
import { formatCountdown, useNowMs } from "./timeFormat";

const S = strings.safety;

/**
 * Non-dismissible `--danger` emergency banner shown at top of Today and Safety whenever any safety node
 * is TRIPPED / SAFE_HOLD / BUS_LOST or a rack has a safety bus disagreement (M5c §4).
 */
export function SafetyEmergencyBanner({ onSafetyPage = false }: { onSafetyPage?: boolean }) {
  const safety = useSafety();
  const silence = useSafetySilence();
  const toast = useToast();
  const data = safety.data;
  const emergency = Boolean(data?.summary.emergency);
  const buzzerNode =
    data?.summary.emergency_nodes.find((n) => n.has_buzzer && n.state === "TRIPPED" && !n.silenced_until) ??
    data?.summary.emergency_nodes.find((n) => n.has_buzzer && n.state === "TRIPPED") ??
    null;
  const nowMs = useNowMs(Boolean(buzzerNode?.silenced_until));

  if (!data || !emergency) return null;

  const first = data.summary.emergency_nodes[0];
  const title =
    data.summary.bus_disagreements > 0 && !first
      ? S.busDisagreementTitle
      : first
        ? `${first.state === "SAFE_HOLD" ? "Safe hold" : first.state === "BUS_LOST" ? "Safety bus lost" : "Safety bus tripped"}${
            first.sources.length ? ` · ${first.sources.map(entityWords).join(", ")}` : ""
          }`
        : "Safety alert active";

  const subParts = [
    first?.rack_name ?? first?.name ?? first?.id,
    data.summary.bus_disagreements > 0 ? "Bus disagreement detected" : null,
    "Urgent alerts repeat every 5 min",
    buzzerNode?.silenced_until
      ? `${S.silenced} (${formatCountdown(buzzerNode.silenced_until, nowMs)} left)`
      : buzzerNode
        ? "Buzzer active"
        : null,
  ].filter(Boolean);

  return (
    <div className="safety-banner" data-tone="danger" role="alert">
      <div className="safety-banner-main">
        <div className="safety-banner-title">
          <span className="safety-dot" data-tone="danger" aria-hidden="true" />
          <span>{title}</span>
        </div>
        <div className="muted small tabular">{subParts.join(" · ")}</div>
      </div>
      <div className="safety-banner-acts">
        {buzzerNode && !buzzerNode.silenced_until && (
          <button
            type="button"
            className="safety-btn-danger-solid safety-btn-sm"
            disabled={silence.isPending}
            onClick={() =>
              silence.mutate(
                { nodeId: buzzerNode.id, minutes: 15 },
                {
                  onSuccess: () => toast.show("Buzzer silenced for 15 min"),
                  onError: (err) => toast.show(errorText(err)),
                },
              )
            }
          >
            {S.silenceBuzzer}
          </button>
        )}
        {!onSafetyPage && (
          <Link to="/safety" className="button-outline safety-btn-sm safety-btn-danger-out">
            {S.emergencyOpen}
          </Link>
        )}
      </div>
    </div>
  );
}
